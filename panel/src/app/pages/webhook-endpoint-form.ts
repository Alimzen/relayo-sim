import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideWebhook } from '@lucide/angular';
import { Api } from '../core/api';
import { EVENT_LABELS } from '../core/events';
import type { EventType, Mode, WebhookEndpoint } from '../core/types';
import { EmptyState, Toasts } from '../ui/ui';

const EVENT_TYPES = Object.keys(EVENT_LABELS) as EventType[];

interface Draft {
  url: string;
  description: string;
  mode: Mode | '';
  events: Partial<Record<EventType, boolean>>;
  inbound: boolean;
  enabled: boolean;
}

const EMPTY = (): Draft => ({ url: '', description: '', mode: '', events: {}, inbound: false, enabled: true });

/**
 * Adds an endpoint (/webhooks/endpoints/new) or edits one (/webhooks/endpoints/:id/edit). Leaving with unsaved
 * changes asks first.
 */
@Component({
  selector: 'app-webhook-endpoint-form',
  imports: [FormsModule, RouterLink, EmptyState, LucideArrowLeft, LucideWebhook],
  template: `
    <div class="page">
      <a class="breadcrumb" [routerLink]="back()"><svg lucideArrowLeft [size]="14"></svg>{{ original() ? 'Endpoint' : 'Webhooks' }}</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Endpoint no encontrado">
            <svg icon lucideWebhook [size]="20"></svg>
            No existe en este proyecto, o se ha borrado.
          </app-empty>
        </div>
      } @else if (loaded()) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ original() ? 'Editar endpoint' : 'Añadir endpoint' }}</h1>
            <p>Otra URL que recibe los eventos, con su propio secreto de firma. Puede quedarse con algunos tipos o con los de un modo.</p>
          </div>
        </header>

        <form class="card" (ngSubmit)="save()">
          <div class="card-body">
            <div class="field">
              <label for="endpoint-url">URL</label>
              <input id="endpoint-url" class="input" type="url" name="url" required placeholder="https://crm.example/webhooks/relayo" [(ngModel)]="draft.url" />
            </div>
            <div class="field">
              <label for="endpoint-description">Descripción</label>
              <input id="endpoint-description" class="input" name="description" maxlength="200" placeholder="CRM" [(ngModel)]="draft.description" />
            </div>
            <div class="field">
              <label for="endpoint-mode">Modo</label>
              <select id="endpoint-mode" class="input" name="mode" [(ngModel)]="draft.mode">
                <option value="">Los dos</option>
                <option value="test">Solo prueba (simulados)</option>
                <option value="live">Solo real</option>
              </select>
            </div>
            <fieldset class="field">
              <legend class="label">Eventos</legend>
              <div class="check-grid">
                @for (type of types; track type) {
                  <label class="check">
                    <input type="checkbox" [name]="'event-' + type" [(ngModel)]="draft.events[type]" />{{ label(type) }}
                  </label>
                }
              </div>
              <span class="hint">Sin marcar ninguno, recibe todos los de los mensajes (con «Correos recibidos», solo esos correos).</span>
            </fieldset>
            <label class="check option endpoint-inbound">
              <input type="checkbox" name="inbound" [(ngModel)]="draft.inbound" />
              <span>
                <strong>Correos recibidos</strong> (<code>inbound</code>)
                <span class="muted small block">Las respuestas y lo que llegue a la dirección de entrada.</span>
              </span>
            </label>
            @if (original()) {
              <label class="check">
                <input type="checkbox" name="enabled" [(ngModel)]="draft.enabled" />Activo
              </label>
            }
          </div>
          <footer class="card-foot">
            <a class="btn btn-sm" [routerLink]="back()">Cancelar</a>
            <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !draft.url.trim()">Guardar</button>
          </footer>
        </form>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>
  `,
})
export class WebhookEndpointFormPage {
  /** From the address; absent when adding. */
  readonly id = input<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly types = EVENT_TYPES;
  protected readonly original = signal<WebhookEndpoint | null>(null);
  protected readonly loaded = signal(false);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected draft: Draft = EMPTY();
  /** Where Cancel goes: the endpoint's page, or the webhooks page when adding. */
  protected readonly back = computed(() => {
    const e = this.original();
    return e ? ['/webhooks/endpoints', e.id] : ['/webhooks'];
  });
  private snapshot = '';
  private saved = false;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.start(id));
    });
  }

  /** Asked by the router before leaving: with unsaved edits, the person decides. */
  canLeave(): boolean {
    if (!this.loaded() || this.saved || this.fingerprint() === this.snapshot) return true;
    return window.confirm('Tienes cambios sin guardar. ¿Salir sin guardarlos?');
  }

  private fingerprint(): string {
    return JSON.stringify(this.draft);
  }

  protected label(type: EventType): string {
    return EVENT_LABELS[type];
  }

  private async start(id: string | undefined): Promise<void> {
    this.loaded.set(false);
    this.missing.set(false);
    this.saved = false;
    if (!id) {
      this.original.set(null);
      this.draft = EMPTY();
      this.snapshot = this.fingerprint();
      this.loaded.set(true);
      return;
    }
    try {
      // The API lists endpoints but does not serve one by id, so it is picked from the list.
      const e = (await this.api.webhookEndpoints()).find((x) => x.id === id);
      if (!e) {
        this.missing.set(true);
        return;
      }
      this.original.set(e);
      this.draft = {
        url: e.url,
        description: e.description ?? '',
        mode: e.mode ?? '',
        events: Object.fromEntries((e.events ?? []).filter((t) => t !== 'inbound').map((t) => [t, true])),
        inbound: e.events?.includes('inbound') ?? false,
        enabled: e.enabled,
      };
      this.snapshot = this.fingerprint();
      this.loaded.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    const d = this.draft;
    const picked = EVENT_TYPES.filter((t) => d.events[t]);
    // Received emails only with their box; ticked alone, the endpoint gets only them.
    const events: Array<EventType | 'inbound'> | null = d.inbound ? [...picked, 'inbound'] : picked.length ? picked : null;
    const body = {
      url: d.url.trim(),
      description: d.description.trim() || null,
      mode: d.mode || null,
      events,
      ...(this.original() && { enabled: d.enabled }),
    };
    try {
      const current = this.original();
      const saved = current ? await this.api.updateWebhookEndpoint(current.id, body) : await this.api.createWebhookEndpoint(body);
      this.saved = true;
      this.toasts.show(current ? 'Endpoint guardado' : 'Endpoint añadido: su secreto está en su página');
      await this.router.navigate(['/webhooks/endpoints', saved.id]);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
