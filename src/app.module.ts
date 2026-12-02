import { readFile } from 'node:fs/promises';
import {
  Inject,
  Injectable,
  Logger,
  Module,
  type DynamicModule,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { AccountsService } from './accounts/accounts.service.js';
import { AuthController, ProjectsController } from './api/account.controllers.js';
import { AdminGuard, PlatformAdminGuard, ProjectGuard, SessionGuard } from './api/auth.js';
import { ActivityLog } from './api/activity.js';
import { UnsubscribeController } from './api/unsubscribe.js';
import { TrackingController } from './api/tracking.js';
import { InboundEmailController, ProjectInboundController } from './api/inbound.js';
import { InboundService } from './inbound/inbound.js';
import { LinkSigner } from './live/links.js';
import { DeliverabilityAlerts } from './analytics/deliverability.js';
import { IncidentsController, StatusController } from './api/status.js';
import { VersionController } from './api/version.js';
import { UpdateChecker } from './updates/updates.js';
import { canConnect, StatusService } from './status/status.js';
import { BatchSends } from './api/batch.js';
import {
  AdminController,
  ManagedReviewController,
  ConnectionsController,
  HealthController,
  InboundController,
  MessagesController,
  ProjectController,
  ScenariosController,
  SmsController,
  InvitesController,
  OpenApiController,
  ActivityController,
  DeliverabilityController,
  PlansController,
  ScheduledController,
  TeamController,
  TemplatesController,
  WebhookDeliveriesController,
} from './api/controllers.js';
import { TemplatesService } from './templates/templates.js';
import { SendingService } from './api/sending.js';
import { TeamService } from './accounts/team.js';
import { ScheduledSends } from './api/scheduled.js';
import { LiveService } from './live/live.service.js';
import { SecretBox } from './live/secrets.js';
import { ManagedSending } from './live/managed.js';
import { SesIdentities } from './live/relay-identities.js';
import { SIM_CONFIG, type SimConfig } from './config.js';
import type { WebhookAttempt } from './domain.js';
import { INFRASTRUCTURE, infrastructure, type Infrastructure } from './infrastructure.js';
import { EVENT_SCHEDULER, type EventScheduler } from './scheduler/scheduler.js';
import { SmtpReportSender } from './reports/sender.js';
import { SimulationService } from './simulation/simulation.service.js';
import { SmtpSimServer } from './smtp/smtp-sim.server.js';
import { LogMailer, SmtpMailer } from './accounts/mailer.js';
import { SIM_STORE, type SimStore } from './store/store.js';
import { WEBHOOK_DISPATCHER, type WebhookDispatcher } from './webhooks/webhooks.js';


/** Starts the SMTP server with the app and stops everything on shutdown. */
@Injectable()
class Lifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('RelayoSim');
  private smtp: SmtpSimServer | undefined;
  private tlsReload: ReturnType<typeof setInterval> | undefined;
  private purgeTimer: ReturnType<typeof setInterval> | undefined;
  /** Port the SMTP server listens on, once started (useful with port 0 in tests). */
  smtpPort: number | undefined;

  constructor(
    @Inject(SIM_CONFIG) private readonly config: SimConfig,
    @Inject(SimulationService) private readonly sim: SimulationService,
    @Inject(INFRASTRUCTURE) private readonly infra: Infrastructure,
    @Inject(LiveService) private readonly live: LiveService,
    @Inject(SIM_STORE) private readonly store: SimStore,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(ScheduledSends) private readonly scheduled: ScheduledSends,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.infra.onWebhookExhausted = (attempt) => void this.alertWebhookFailing(attempt);
    this.startRetention();
    this.scheduled.start();
    await this.resealSecrets();
    await this.startSmtp();
  }

  /** Emails a project's owner when an event used up its webhook tries: at most once a day per project. */
  private async alertWebhookFailing(attempt: WebhookAttempt): Promise<void> {
    try {
      if ((await this.store.nextAttempt(`webhook-alert|${attempt.projectId}`, 86_400_000)) > 1) return;
      const project = await this.store.getProject(attempt.projectId);
      const owner = project?.ownerId ? await this.store.getUser(project.ownerId) : undefined;
      if (project && owner) await this.accounts.notifyWebhookFailing(owner, project, attempt);
    } catch (error) {
      this.logger.warn(`Could not send the webhook failure alert: ${(error as Error).message}`);
    }
  }

  /** After a SECRETS_KEY change: moves every stored secret to the new key, so the old one can be dropped. */
  private async resealSecrets(): Promise<void> {
    if (!this.config.previousSecretsKeys?.length) return;
    const { resealed, unreadable } = await this.live.resealSecrets();
    this.logger.log(`SECRETS_KEY rotation: ${resealed} secrets sealed with the new key`);
    if (unreadable) this.logger.warn(`SECRETS_KEY rotation: ${unreadable} secrets open with no key; their connections need their credentials again`);
    else this.logger.log('SECRETS_KEY rotation: every secret uses the new key, SECRETS_KEY_PREVIOUS can be removed');
  }

  /**
   * Deletes messages older than RETENTION_DAYS (and expired sessions and tokens): at start, then every hour.
   * Projects with their own retention (their plan) are purged by it instead.
   */
  private startRetention(): void {
    const days = this.config.retentionDays ?? 7;
    const cutoff = (d: number) => (d > 0 ? new Date(Date.now() - d * 86_400_000) : new Date(0));
    const run = async () => {
      const custom = await this.store.listCustomRetention();
      const { messages } = await this.store.purge(cutoff(days), custom.map((c) => c.projectId));
      let own = 0;
      for (const { projectId, days: projectDays } of custom) own += await this.store.purgeProject(projectId, cutoff(projectDays));
      if (messages + own) this.logger.log(`Retention: deleted ${messages + own} messages`);
    };
    const purge = () => void run().catch((error: Error) => this.logger.warn(`Retention purge failed: ${error.message}`));
    purge();
    this.purgeTimer = setInterval(purge, 60 * 60_000);
    this.purgeTimer.unref();
  }

  private async startSmtp(): Promise<void> {
    if (this.config.smtpPort === undefined) return;
    const tls = this.config.tls;
    const loadTls = async () =>
      tls && 'keyFile' in tls ? { key: await readFile(tls.keyFile, 'utf8'), cert: await readFile(tls.certFile, 'utf8') } : tls;
    const initial = await loadTls().catch((error: Error) => {
      // On a first deploy the proxy may still be getting the certificate: fail, and let the restart policy retry.
      throw new Error(`Cannot read the SMTP TLS certificate (TLS_KEY_FILE / TLS_CERT_FILE): ${error.message}`);
    });
    this.smtp = new SmtpSimServer(this.sim, {
      port: this.config.smtpPort,
      host: this.config.host,
      maxHangMs: this.config.maxHangMs,
      live: this.live,
      ...(initial && { tls: initial }),
    });
    if (tls && 'keyFile' in tls) {
      // Certificates from files renew (Let's Encrypt, every ~60 days): pick up the new ones twice a day.
      this.tlsReload = setInterval(() => {
        void loadTls().then(
          (fresh) => fresh && this.smtp?.updateTls(fresh),
          (error: Error) => this.logger.warn(`Could not reload the TLS certificate: ${error.message}`),
        );
      }, 12 * 3_600_000);
      this.tlsReload.unref();
    }
    this.smtpPort = await this.smtp.listen();
    this.logger.log(`SMTP listening on ${this.config.host}:${this.smtpPort}`);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.tlsReload);
    clearInterval(this.purgeTimer);
    await this.scheduled.stop();
    await this.smtp?.close();
    await this.infra.close();
  }
}

export { Lifecycle };

@Module({})
export class AppModule {
  static forRoot(config: SimConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        OpenApiController,
        ActivityController,
        DeliverabilityController,
        PlansController,
        ScenariosController,
        AuthController,
        ProjectsController,
        MessagesController,
        SmsController,
        ConnectionsController,
        InboundController,
        ProjectController,
        AdminController,
        ManagedReviewController,
        UnsubscribeController,
        TrackingController,
        StatusController,
        IncidentsController,
        VersionController,
        InboundEmailController,
        ProjectInboundController,
        WebhookDeliveriesController,
        TemplatesController,
        ScheduledController,
        TeamController,
        InvitesController,
      ],
      providers: [
        { provide: SIM_CONFIG, useValue: config },
        { provide: INFRASTRUCTURE, useFactory: () => infrastructure(config) },
        { provide: SIM_STORE, useFactory: (i: Infrastructure) => i.store, inject: [INFRASTRUCTURE] },
        { provide: EVENT_SCHEDULER, useFactory: (i: Infrastructure) => i.scheduler, inject: [INFRASTRUCTURE] },
        { provide: WEBHOOK_DISPATCHER, useFactory: (i: Infrastructure) => i.dispatcher, inject: [INFRASTRUCTURE] },
        {
          provide: SimulationService,
          useFactory: (store: SimStore, scheduler: EventScheduler, dispatcher: WebhookDispatcher) =>
            new SimulationService(store, scheduler, dispatcher, {
              timeScale: config.timeScale,
              reports: new SmtpReportSender(),
              ...(config.limits && { limits: config.limits }),
            }),
          inject: [SIM_STORE, EVENT_SCHEDULER, WEBHOOK_DISPATCHER],
        },
        {
          provide: AccountsService,
          useFactory: (store: SimStore, sim: SimulationService) =>
            new AccountsService(store, sim, {
              signup: config.signup,
              publicUrl: config.publicUrl ?? `http://localhost:${config.httpPort}`,
              mailer: config.mail ? new SmtpMailer(config.mail.url, config.mail.from) : new LogMailer(),
              // Without a real mailer the verification link could not reach anyone.
              requireVerification: !!config.mail,
              ...(config.adminEmails && { adminEmails: config.adminEmails }),
              // Two-factor secrets sealed like provider credentials.
              ...(config.secretsKey && { secrets: new SecretBox(config.secretsKey, config.previousSecretsKeys) }),
            }),
          inject: [SIM_STORE, SimulationService],
        },
        {
          provide: LiveService,
          useFactory: (store: SimStore, dispatcher: WebhookDispatcher, accounts: AccountsService) => {
            const box = config.secretsKey ? new SecretBox(config.secretsKey, config.previousSecretsKeys) : undefined;
            const identities = config.managed?.sesRegion ? new SesIdentities(config.managed.sesRegion) : undefined;
            const managed = config.managed && box ? new ManagedSending(store, box, config.managed, undefined, identities) : undefined;
            const publicUrl = config.publicUrl ?? `http://localhost:${config.httpPort}`;
            const links = config.secretsKey ? new LinkSigner(config.secretsKey, publicUrl) : undefined;
            const alerts = new DeliverabilityAlerts(store, (mail) => accounts.deliver(mail), publicUrl);
            return new LiveService(store, dispatcher, box, managed, config.publicUrl, links, alerts);
          },
          inject: [SIM_STORE, WEBHOOK_DISPATCHER, AccountsService],
        },
        { provide: TemplatesService, useFactory: (store: SimStore) => new TemplatesService(store), inject: [SIM_STORE] },
        SendingService,
        {
          provide: TeamService,
          useFactory: (store: SimStore, accounts: AccountsService) =>
            new TeamService(store, (mail) => accounts.deliver(mail), config.publicUrl ?? `http://localhost:${config.httpPort}`),
          inject: [SIM_STORE, AccountsService],
        },
        {
          provide: UpdateChecker,
          useFactory: () => new UpdateChecker({ ...(config.updateRepo && { repo: config.updateRepo }), ...(process.env.GIT_SHA && { commit: process.env.GIT_SHA }) }),
        },
        ScheduledSends,
        ActivityLog,
        BatchSends,
        {
          provide: StatusService,
          useFactory: (store: SimStore, infra: Infrastructure, lifecycle: Lifecycle) => {
            const service = new StatusService(store, async () => {
              const checks = await infra.check();
              return {
                api: true,
                ...(checks.database !== undefined && { database: checks.database === 'ok' }),
                ...(checks.redis !== undefined && { queues: checks.redis === 'ok' }),
                ...(config.smtpPort !== undefined && { smtp: lifecycle.smtpPort !== undefined && (await canConnect(lifecycle.smtpPort)) }),
              };
            });
            service.start();
            return service;
          },
          inject: [SIM_STORE, INFRASTRUCTURE, Lifecycle],
        },
        {
          provide: InboundService,
          useFactory: (store: SimStore, dispatcher: WebhookDispatcher) => new InboundService(store, dispatcher),
          inject: [SIM_STORE, WEBHOOK_DISPATCHER],
        },
        ProjectGuard,
        SessionGuard,
        AdminGuard,
        PlatformAdminGuard,
        Lifecycle,
      ],
    };
  }
}
