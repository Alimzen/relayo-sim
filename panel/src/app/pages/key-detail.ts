import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideKeyRound, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { fullDate, timeAgo } from '../core/format';
import type { ApiKey } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

/** One API key, at /keys/:id: what it can do, when it was used, and revoking it. The secret itself is never shown again. */
@Component({
  selector: 'app-key-detail',
  imports: [RouterLink, Badge, CopyButton, EmptyState, Modal, LucideArrowLeft, LucideKeyRound, LucideTrash],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/keys"><svg lucideArrowLeft [size]="14"></svg>Claves de API</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Clave no encontrada">
            <svg icon lucideKeyRound [size]="20"></svg>
            No existe en este proyecto.
          </app-empty>
        </div>
      } @else if (key(); as k) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ k.name }}</h1>
            <p>
              <code>{{ k.prefix }}…</code> ·
              @if (k.revokedAt) {
                Revocada {{ ago(k.revokedAt) }}
              } @else {
                Activa
              }
            </p>
          </div>
          @if (!k.revokedAt) {
            <div class="row">
              <button type="button" class="btn btn-danger" (click)="revoking.set(true)"><svg lucideTrash [size]="14"></svg>Revocar</button>
            </div>
          }
        </header>

        <section class="card">
          <header class="card-head"><h2>Detalles</h2></header>
          <div class="card-body">
            <dl class="props">
              <div>
                <dt>Id</dt>
                <dd><code class="truncate">{{ k.id }}</code><app-copy [value]="k.id" label="Copiar id" /></dd>
              </div>
              <div>
                <dt>Prefijo</dt>
                <dd><code>{{ k.prefix }}…</code></dd>
              </div>
              <div>
                <dt>Modo</dt>
                <dd><app-badge [tone]="k.mode === 'live' ? 'good' : 'neutral'">{{ k.mode === 'live' ? 'En vivo' : 'Prueba' }}</app-badge></dd>
              </div>
              <div>
                <dt>Permisos</dt>
                <dd>{{ permission(k) }}</dd>
              </div>
              @if (k.permission === 'send') {
                <div>
                  <dt>Dominios del remitente</dt>
                  <dd class="wrap">
                    @for (d of k.allowedDomains ?? []; track d) {
                      <span class="chip mono">{{ d }}</span>
                    } @empty {
                      <span class="muted">Cualquiera</span>
                    }
                  </dd>
                </div>
              }
              <div>
                <dt>Creada</dt>
                <dd>{{ full(k.createdAt) }}</dd>
              </div>
              <div>
                <dt>Último uso</dt>
                <dd>{{ k.lastUsedAt ? full(k.lastUsedAt) : 'Nunca' }}</dd>
              </div>
              @if (k.revokedAt) {
                <div>
                  <dt>Revocada</dt>
                  <dd>{{ full(k.revokedAt) }}</dd>
                </div>
              }
            </dl>
          </div>
        </section>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Revocar clave" [open]="revoking()" (closed)="revoking.set(false)">
      <p class="text-2">
        La clave <strong>{{ key()?.name }}</strong> (<code>{{ key()?.prefix }}…</code>) dejará de funcionar al momento. No se puede
        deshacer.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="revoking.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="revoke()" [disabled]="busy()">Revocar clave</button>
      </div>
    </app-modal>
  `,
})
export class KeyDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly key = signal<ApiKey | null>(null);
  protected readonly missing = signal(false);
  protected readonly revoking = signal(false);
  protected readonly busy = signal(false);
  protected readonly full = fullDate;
  protected readonly ago = (value: string) => timeAgo(value);

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected permission(k: ApiKey): string {
    return k.permission === 'send' ? 'Solo enviar' : k.permission === 'read' ? 'Solo consultar' : 'Completos: enviar, consultar y configurar';
  }

  /** The API lists keys but does not serve one by id, so it is picked from the list. */
  private async load(id: string): Promise<void> {
    this.key.set(null);
    this.missing.set(false);
    try {
      const found = (await this.api.keys()).find((k) => k.id === id);
      if (found) this.key.set(found);
      else this.missing.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async revoke(): Promise<void> {
    const k = this.key();
    if (!k || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.revokeKey(k.id);
      this.revoking.set(false);
      this.toasts.show(`Clave «${k.name}» revocada`);
      await this.load(k.id);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
