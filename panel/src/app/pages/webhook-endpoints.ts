import { Component, inject, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucidePencil, LucidePlus, LucideSend, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { EVENT_LABELS } from '../core/events';
import type { EventType, WebhookEndpoint } from '../core/types';
import { Modal, Toasts } from '../ui/ui';

/** More URLs for the project's events, each with its own secret and the events (and mode) it wants. */
@Component({
  selector: 'app-webhook-endpoints',
  imports: [RouterLink, Modal, LucidePencil, LucidePlus, LucideSend, LucideTrash],
  template: `
    <section class="card">
      <header class="card-head">
        <div>
          <h2>Más endpoints</h2>
          <p class="muted small">
            Otras URLs que reciben los eventos, cada una con su secreto. Pueden quedarse solo con algunos tipos (por ejemplo, rebotes y
            quejas para el CRM) o solo con los de un modo.
          </p>
        </div>
        @if ((endpoints()?.length ?? 0) >= 10) {
          <button type="button" class="btn btn-sm" disabled><svg lucidePlus [size]="14"></svg>Añadir</button>
        } @else {
          <a class="btn btn-sm" routerLink="/webhooks/endpoints/new"><svg lucidePlus [size]="14"></svg>Añadir</a>
        }
      </header>
      @if (endpoints(); as list) {
        @if (list.length) {
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Eventos</th>
                  <th>Modo</th>
                  <th><span class="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                @for (e of list; track e.id) {
                  <tr class="clickable" [class.muted]="!e.enabled" (click)="open(e)" tabindex="0" (keydown.enter)="open(e)">
                    <td class="cell-main">
                      <a class="row-link" [routerLink]="['/webhooks/endpoints', e.id]" (click)="$event.stopPropagation()"><code class="truncate">{{ e.url }}</code></a>
                      <div class="muted small">
                        {{ e.description ?? '' }}
                        @if (!e.enabled) {
                          <span class="chip">En pausa</span>
                        }
                      </div>
                    </td>
                    <td class="small">{{ e.events ? labels(e.events) : 'Todos' }}</td>
                    <td class="small">{{ e.mode === 'live' ? 'Real' : e.mode === 'test' ? 'Prueba' : 'Los dos' }}</td>
                    <td class="nowrap">
                      <button type="button" class="icon-button" (click)="$event.stopPropagation(); test(e)" [disabled]="busy()" title="Enviar evento de prueba" aria-label="Enviar evento de prueba">
                        <svg lucideSend [size]="15"></svg>
                      </button>
                      <a class="icon-button" [routerLink]="['/webhooks/endpoints', e.id, 'edit']" (click)="$event.stopPropagation()" title="Editar" aria-label="Editar el endpoint">
                        <svg lucidePencil [size]="15"></svg>
                      </a>
                      <button type="button" class="icon-button" (click)="$event.stopPropagation(); removing.set(e)" title="Borrar" aria-label="Borrar el endpoint">
                        <svg lucideTrash [size]="15"></svg>
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="card-body"><p class="muted small">Ninguno: los eventos solo van a la URL principal.</p></div>
        }
      } @else {
        <div class="card-body stack"><div class="skeleton"></div></div>
      }
    </section>

    <app-modal heading="Borrar el endpoint" [open]="!!removing()" (closed)="removing.set(null)">
      <p class="text-2">Deja de recibir eventos al momento. Sus entregas siguen en el registro.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(null)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Borrar</button>
      </div>
    </app-modal>
  `,
})
export class WebhookEndpoints {
  /** After a test event: the delivery log has a new row. */
  readonly tested = output<void>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly endpoints = signal<WebhookEndpoint[] | null>(null);
  protected readonly removing = signal<WebhookEndpoint | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    this.api.webhookEndpoints().then(
      (list) => this.endpoints.set(list),
      (error) => {
        this.endpoints.set([]);
        this.toasts.error(error);
      },
    );
  }

  protected labels(types: Array<EventType | 'inbound'>): string {
    return types.map((t) => (t === 'inbound' ? 'Recibidos' : EVENT_LABELS[t])).join(', ');
  }

  protected open(e: WebhookEndpoint): void {
    void this.router.navigate(['/webhooks/endpoints', e.id]);
  }

  protected async test(e: WebhookEndpoint): Promise<void> {
    await this.run(async () => {
      const attempt = await this.api.testWebhook(e.id);
      if (attempt.ok) this.toasts.show(`El endpoint respondió ${attempt.statusCode} en ${attempt.durationMs} ms`);
      else this.toasts.error(new Error(`El evento de prueba falló: ${attempt.statusCode ? `HTTP ${attempt.statusCode}` : attempt.error}`));
      this.tested.emit();
    });
  }

  protected async remove(): Promise<void> {
    const e = this.removing();
    if (!e) return;
    await this.run(async () => {
      await this.api.deleteWebhookEndpoint(e.id);
      this.endpoints.update((list) => list?.filter((x) => x.id !== e.id) ?? null);
      this.removing.set(null);
      this.toasts.show('Endpoint borrado');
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
