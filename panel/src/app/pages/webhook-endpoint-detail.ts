import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideEye, LucideEyeOff, LucidePencil, LucideRefreshCw, LucideSend, LucideTrash, LucideWebhook } from '@lucide/angular';
import { Api } from '../core/api';
import { EVENT_LABELS } from '../core/events';
import { fullDate } from '../core/format';
import type { WebhookEndpoint } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

/** One extra endpoint, at /webhooks/endpoints/:id: what it receives, its signing secret, a test event and deleting it. */
@Component({
  selector: 'app-webhook-endpoint-detail',
  imports: [
    RouterLink,
    Badge,
    CopyButton,
    EmptyState,
    Modal,
    LucideArrowLeft,
    LucideEye,
    LucideEyeOff,
    LucidePencil,
    LucideRefreshCw,
    LucideSend,
    LucideTrash,
    LucideWebhook,
  ],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/webhooks"><svg lucideArrowLeft [size]="14"></svg>Webhooks</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Endpoint no encontrado">
            <svg icon lucideWebhook [size]="20"></svg>
            No existe en este proyecto, o se ha borrado.
          </app-empty>
        </div>
      } @else if (endpoint(); as e) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ e.description || e.url }}</h1>
            <p>
              <code class="truncate">{{ e.url }}</code> ·
              <app-badge [tone]="e.enabled ? 'good' : 'neutral'">{{ e.enabled ? 'Activo' : 'En pausa' }}</app-badge>
            </p>
          </div>
          <div class="row">
            <button type="button" class="btn" (click)="test()" [disabled]="busy()"><svg lucideSend [size]="14"></svg>Enviar evento de prueba</button>
            <a class="btn" [routerLink]="['/webhooks/endpoints', e.id, 'edit']"><svg lucidePencil [size]="14"></svg>Editar</a>
            <button type="button" class="btn btn-danger" (click)="removing.set(true)"><svg lucideTrash [size]="14"></svg>Borrar</button>
          </div>
        </header>

        <div class="stack">
          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props">
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ e.id }}</code><app-copy [value]="e.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>URL</dt>
                  <dd><code class="truncate">{{ e.url }}</code><app-copy [value]="e.url" label="Copiar URL" /></dd>
                </div>
                @if (e.description) {
                  <div>
                    <dt>Descripción</dt>
                    <dd>{{ e.description }}</dd>
                  </div>
                }
                <div>
                  <dt>Modo</dt>
                  <dd>{{ e.mode === 'live' ? 'Solo real' : e.mode === 'test' ? 'Solo prueba' : 'Los dos' }}</dd>
                </div>
                <div>
                  <dt>Eventos</dt>
                  <dd class="wrap">
                    @for (t of events(e); track t) {
                      <span class="chip">{{ t }}</span>
                    } @empty {
                      <span class="chip">Todos los de los mensajes</span>
                    }
                  </dd>
                </div>
                <div>
                  <dt>Añadido</dt>
                  <dd>{{ full(e.createdAt) }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section class="card">
            <header class="card-head">
              <div>
                <h2>Secreto de firma</h2>
                <p class="muted small">Verifica con él la cabecera <code>Relayo-Signature</code> de lo que llega a este endpoint.</p>
              </div>
            </header>
            <div class="card-body">
              <div class="secret">
                <code>{{ secret() ?? mask }}</code>
                <button type="button" class="icon-button" (click)="toggleSecret()" [disabled]="busy()" [attr.aria-label]="secret() ? 'Ocultar' : 'Mostrar'">
                  @if (secret()) {
                    <svg lucideEyeOff [size]="15"></svg>
                  } @else {
                    <svg lucideEye [size]="15"></svg>
                  }
                </button>
                @if (secret(); as value) {
                  <app-copy [value]="value" label="Copiar secreto" />
                }
              </div>
            </div>
            <footer class="card-foot">
              <span class="muted small">Al rotarlo, las firmas con el secreto anterior dejan de ser válidas.</span>
              <button type="button" class="btn btn-sm" (click)="rotating.set(true)"><svg lucideRefreshCw [size]="14"></svg>Rotar</button>
            </footer>
          </section>
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Rotar el secreto" [open]="rotating()" (closed)="rotating.set(false)">
      <p class="text-2">Se genera un secreto nuevo y el actual deja de valer al momento. Tendrás que actualizarlo en quien recibe este endpoint.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="rotating.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="rotate()" [disabled]="busy()">Rotar secreto</button>
      </div>
    </app-modal>

    <app-modal heading="Borrar el endpoint" [open]="removing()" (closed)="removing.set(false)">
      <p class="text-2">Deja de recibir eventos al momento. Sus entregas siguen en el registro.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Borrar</button>
      </div>
    </app-modal>
  `,
})
export class WebhookEndpointDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly endpoint = signal<WebhookEndpoint | null>(null);
  protected readonly missing = signal(false);
  /** Fetched when asked for, and dropped when the page changes endpoint. */
  protected readonly secret = signal<string | null>(null);
  protected readonly rotating = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = signal(false);
  protected readonly mask = '•'.repeat(32);
  protected readonly full = fullDate;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected events(e: WebhookEndpoint): string[] {
    return (e.events ?? []).map((t) => (t === 'inbound' ? 'Recibidos' : EVENT_LABELS[t]));
  }

  /** The API lists endpoints but does not serve one by id, so it is picked from the list. */
  private async load(id: string): Promise<void> {
    this.endpoint.set(null);
    this.secret.set(null);
    this.missing.set(false);
    try {
      const found = (await this.api.webhookEndpoints()).find((e) => e.id === id);
      if (found) this.endpoint.set(found);
      else this.missing.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async toggleSecret(): Promise<void> {
    const e = this.endpoint();
    if (!e) return;
    if (this.secret()) return this.secret.set(null);
    await this.run(async () => this.secret.set((await this.api.webhookEndpointSecret(e.id)).secret));
  }

  protected async rotate(): Promise<void> {
    const e = this.endpoint();
    if (!e) return;
    await this.run(async () => {
      this.secret.set((await this.api.rotateWebhookEndpointSecret(e.id)).secret);
      this.rotating.set(false);
      this.toasts.show('Secreto rotado: el anterior ya no vale');
    });
  }

  protected async test(): Promise<void> {
    const e = this.endpoint();
    if (!e) return;
    await this.run(async () => {
      const attempt = await this.api.testWebhook(e.id);
      if (attempt.ok) this.toasts.show(`El endpoint respondió ${attempt.statusCode} en ${attempt.durationMs} ms`);
      else this.toasts.error(new Error(`El evento de prueba falló: ${attempt.statusCode ? `HTTP ${attempt.statusCode}` : attempt.error}`));
    });
  }

  protected async remove(): Promise<void> {
    const e = this.endpoint();
    if (!e) return;
    await this.run(async () => {
      await this.api.deleteWebhookEndpoint(e.id);
      this.toasts.show('Endpoint borrado');
      await this.router.navigateByUrl('/webhooks');
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
