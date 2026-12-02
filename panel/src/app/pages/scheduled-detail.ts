import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideClock, LucideX } from '@lucide/angular';
import { Api, ApiError } from '../core/api';
import { fullDate, timeAgo } from '../core/format';
import { SCHEDULED_STATUS } from '../core/scheduled-status';
import type { ScheduledSend } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

/** One scheduled send, at /scheduled/:id: when it goes out, to whom, what happened, and canceling it while it is pending. */
@Component({
  selector: 'app-scheduled-detail',
  imports: [RouterLink, Badge, CopyButton, EmptyState, Modal, LucideArrowLeft, LucideClock, LucideX],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/scheduled"><svg lucideArrowLeft [size]="14"></svg>Programados</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Envío no encontrado">
            <svg icon lucideClock [size]="20"></svg>
            No existe en este proyecto.
          </app-empty>
        </div>
      } @else if (send(); as s) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ s.summary }}</h1>
            <p>
              <app-badge [tone]="status(s).tone">{{ status(s).label }}</app-badge> · {{ s.channel === 'email' ? 'Email' : 'SMS' }} · {{ ago(s.sendAt) }}
            </p>
          </div>
          <div class="row">
            @if (s.messageId) {
              <a class="btn" [routerLink]="['/messages', s.messageId]">Ver mensaje</a>
            }
            @if (s.status === 'pending') {
              <button type="button" class="btn btn-danger" (click)="canceling.set(true)"><svg lucideX [size]="14"></svg>Cancelar envío</button>
            }
          </div>
        </header>

        <section class="card">
          <header class="card-head"><h2>Detalles</h2></header>
          <div class="card-body">
            <dl class="props">
              <div>
                <dt>Id</dt>
                <dd><code class="truncate">{{ s.id }}</code><app-copy [value]="s.id" label="Copiar id" /></dd>
              </div>
              <div>
                <dt>Sale</dt>
                <dd>{{ full(s.sendAt) }}</dd>
              </div>
              <div>
                <dt>Estado</dt>
                <dd><app-badge [tone]="status(s).tone">{{ status(s).label }}</app-badge></dd>
              </div>
              <div>
                <dt>Canal</dt>
                <dd>{{ s.channel === 'email' ? 'Email' : 'SMS' }} · {{ s.mode === 'live' ? 'En vivo' : 'Prueba' }}</dd>
              </div>
              <div>
                <dt>Para</dt>
                <dd class="wrap">
                  @for (r of s.recipients; track r) {
                    <span class="chip">{{ r }}</span>
                  }
                </dd>
              </div>
              @if (s.messageId) {
                <div>
                  <dt>Mensaje</dt>
                  <dd><a [routerLink]="['/messages', s.messageId]"><code>{{ s.messageId }}</code></a></dd>
                </div>
              }
              @if (s.error) {
                <div>
                  <dt>Error</dt>
                  <dd class="danger-text">{{ s.error }}</dd>
                </div>
              }
            </dl>
          </div>
        </section>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Cancelar el envío" [open]="canceling()" (closed)="canceling.set(false)">
      <p class="text-2">«{{ send()?.summary }}» no se enviará. Esto no se puede deshacer.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="canceling.set(false)">Volver</button>
        <button type="button" class="btn btn-danger" (click)="cancel()" [disabled]="busy()">Cancelar el envío</button>
      </div>
    </app-modal>
  `,
})
export class ScheduledDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly send = signal<ScheduledSend | null>(null);
  protected readonly missing = signal(false);
  protected readonly canceling = signal(false);
  protected readonly busy = signal(false);
  protected readonly full = fullDate;
  protected readonly ago = (value: string) => timeAgo(value);
  protected readonly status = (s: ScheduledSend) => SCHEDULED_STATUS[s.status];

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    this.send.set(null);
    this.missing.set(false);
    try {
      this.send.set(await this.api.scheduledSend(id));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async cancel(): Promise<void> {
    const s = this.send();
    if (!s || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.cancelScheduled(s.id);
      this.canceling.set(false);
      this.toasts.show('Envío cancelado');
      await this.load(s.id);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
