import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideRotateCcw, LucideWebhook } from '@lucide/angular';
import { Api, ApiError } from '../core/api';
import { formatNumber, fullDate } from '../core/format';
import type { WebhookDeliveryDetail } from '../core/types';
import { TRIGGERS, deliveryAnswer, deliveryLook, deliveryTone } from '../core/webhook-view';
import { Badge, CopyButton, EmptyState, Toasts } from '../ui/ui';

/** One delivery of an event to a webhook, at /webhooks/deliveries/:id: what was sent, what came back, and sending it again. */
@Component({
  selector: 'app-webhook-delivery-detail',
  imports: [RouterLink, Badge, CopyButton, EmptyState, LucideArrowLeft, LucideRotateCcw, LucideWebhook],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/webhooks"><svg lucideArrowLeft [size]="14"></svg>Webhooks</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Entrega no encontrada">
            <svg icon lucideWebhook [size]="20"></svg>
            No existe en este proyecto, o ya pasó su periodo de retención.
          </app-empty>
        </div>
      } @else if (delivery(); as d) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ look(d).label }}</h1>
            <p>
              <app-badge [tone]="tone(d)">{{ answer(d) }}</app-badge> en {{ format(d.durationMs) }} ms · {{ full(d.createdAt) }}
            </p>
          </div>
          @if (d.trigger !== 'test') {
            <div class="row">
              <button type="button" class="btn btn-primary" (click)="redeliver()" [disabled]="busy() || !d.event">
                <svg lucideRotateCcw [size]="14"></svg>Reenviar
              </button>
            </div>
          }
        </header>

        <div class="stack">
          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props delivery-props">
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ d.id }}</code><app-copy [value]="d.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>Evento</dt>
                  <dd><app-badge [tone]="look(d).tone">{{ look(d).label }}</app-badge> <code>{{ d.eventId }}</code></dd>
                </div>
                <div>
                  <dt>Destinatario</dt>
                  <dd>{{ d.recipient }}</dd>
                </div>
                <div>
                  <dt>URL</dt>
                  <dd>
                    <code class="truncate">{{ d.url }}</code>
                    @if (d.endpointId) {
                      · <a [routerLink]="['/webhooks/endpoints', d.endpointId]">Ver el endpoint</a>
                    }
                  </dd>
                </div>
                <div>
                  <dt>Respuesta</dt>
                  <dd><app-badge [tone]="tone(d)">{{ answer(d) }}</app-badge> en {{ format(d.durationMs) }} ms</dd>
                </div>
                <div>
                  <dt>Origen</dt>
                  <dd>
                    {{ triggers[d.trigger] }}
                    @if (d.trigger === 'auto') {
                      (intento {{ d.attempt }} de {{ d.maxAttempts }}{{ d.willRetry ? ', reintentará' : '' }})
                    }
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          @if (d.responseBody) {
            <section class="card">
              <header class="card-head"><h2>Cuerpo de la respuesta</h2></header>
              <div class="card-body"><pre class="delivery-pre">{{ d.responseBody }}</pre></div>
            </section>
          }

          <section class="card">
            <header class="card-head"><h2>Evento enviado</h2></header>
            <div class="card-body">
              @if (d.event) {
                <pre class="delivery-pre">{{ json(d.event) }}</pre>
              } @else {
                <p class="muted small">
                  {{ d.trigger === 'test' ? 'Evento de prueba: no se guarda.' : 'El evento ya no existe: se borró con su mensaje al pasar el periodo de retención.' }}
                </p>
              }
            </div>
          </section>
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>
  `,
})
export class WebhookDeliveryDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly delivery = signal<WebhookDeliveryDetail | null>(null);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly triggers = TRIGGERS;
  protected readonly look = deliveryLook;
  protected readonly answer = deliveryAnswer;
  protected readonly tone = deliveryTone;
  protected readonly format = formatNumber;
  protected readonly full = fullDate;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    this.delivery.set(null);
    this.missing.set(false);
    try {
      this.delivery.set(await this.api.webhookDelivery(id));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }

  /** Sends it again; the result is a new delivery, so the person lands on its page. */
  protected async redeliver(): Promise<void> {
    const d = this.delivery();
    if (!d || this.busy()) return;
    this.busy.set(true);
    try {
      const attempt = await this.api.redeliverWebhook(d.id);
      if (attempt.ok) this.toasts.show(`Reenviado: tu endpoint respondió ${attempt.statusCode}`);
      else this.toasts.error(new Error(`El reenvío falló: ${deliveryAnswer(attempt)}`));
      await this.router.navigate(['/webhooks/deliveries', attempt.id]);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
