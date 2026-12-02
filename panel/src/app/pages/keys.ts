import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideKeyRound, LucidePlus, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { fullDate, timeAgo } from '../core/format';
import type { ApiKey } from '../core/types';
import { Badge, EmptyState, Modal, Toasts } from '../ui/ui';

@Component({
  selector: 'app-keys',
  imports: [RouterLink, Badge, EmptyState, Modal, LucideKeyRound, LucidePlus, LucideTrash],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>Claves de API</h1>
          <p>Autentican la API HTTP y el SMTP del simulador. Usa una por entorno o aplicación.</p>
        </div>
        <a class="btn btn-primary" routerLink="/keys/new"><svg lucidePlus [size]="15"></svg>Nueva clave</a>
      </header>

      <section class="card">
        @if (keys() === null) {
          <div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div>
        } @else if (keys()!.length === 0) {
          <app-empty heading="No hay claves">
            <svg icon lucideKeyRound [size]="20"></svg>
            Crea una para enviar mensajes al simulador.
          </app-empty>
        } @else {
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Clave</th>
                  <th class="hide-sm">Creada</th>
                  <th class="hide-sm">Último uso</th>
                  <th><span class="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                @for (key of keys(); track key.id) {
                  <tr class="clickable" [class.revoked]="key.revokedAt" (click)="open(key)" tabindex="0" (keydown.enter)="open(key)">
                    <td class="cell-main">
                      <a class="row-link" [routerLink]="['/keys', key.id]" (click)="$event.stopPropagation()">{{ key.name }}</a>
                      <app-badge [tone]="key.mode === 'live' ? 'good' : 'neutral'">{{ key.mode === 'live' ? 'En vivo' : 'Prueba' }}</app-badge>
                      @if (key.permission !== 'full') {
                        <span class="chip">{{ key.permission === 'send' ? 'Solo envío' : 'Solo lectura' }}</span>
                      }
                      @if (key.allowedDomains) {
                        <div class="muted small">Desde {{ key.allowedDomains.join(', ') }}</div>
                      }
                    </td>
                    <td>
                      <code>{{ key.prefix }}…</code>
                      @if (key.revokedAt) {
                        <app-badge tone="neutral">Revocada</app-badge>
                      }
                    </td>
                    <td class="hide-sm muted nowrap" [title]="full(key.createdAt)">{{ ago(key.createdAt) }}</td>
                    <td class="hide-sm muted nowrap" [title]="key.lastUsedAt ? full(key.lastUsedAt) : ''">
                      {{ key.lastUsedAt ? ago(key.lastUsedAt) : 'Nunca' }}
                    </td>
                    <td class="cell-actions">
                      @if (!key.revokedAt) {
                        <button type="button" class="icon-button" (click)="$event.stopPropagation(); confirmRevoke(key)" [attr.aria-label]="'Revocar ' + key.name" title="Revocar">
                          <svg lucideTrash [size]="15"></svg>
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
      @if (activeCount() === 1) {
        <p class="muted small page-note">Este proyecto solo tiene una clave activa: si la revocas, nada podrá enviar hasta que crees otra.</p>
      }
    </div>

    <app-modal heading="Revocar clave" [open]="!!revoking()" (closed)="revoking.set(null)">
      <p class="text-2">
        La clave <strong>{{ revoking()?.name }}</strong> (<code>{{ revoking()?.prefix }}…</code>) dejará de funcionar al momento. No
        se puede deshacer.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="revoking.set(null)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="revoke()" [disabled]="busy()">Revocar clave</button>
      </div>
    </app-modal>
  `,
})
export class KeysPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly keys = signal<ApiKey[] | null>(null);
  protected readonly revoking = signal<ApiKey | null>(null);
  protected readonly busy = signal(false);
  protected readonly activeCount = computed(() => (this.keys() ?? []).filter((k) => !k.revokedAt).length);
  protected readonly full = fullDate;
  protected readonly ago = (value: string) => timeAgo(value);
  constructor() {
    void this.load();
  }

  protected open(key: ApiKey): void {
    void this.router.navigate(['/keys', key.id]);
  }

  protected confirmRevoke(key: ApiKey): void {
    this.revoking.set(key);
  }

  protected async revoke(): Promise<void> {
    const key = this.revoking();
    if (!key) return;
    await this.run(async () => {
      await this.api.revokeKey(key.id);
      this.revoking.set(null);
      this.toasts.show(`Clave «${key.name}» revocada`);
      await this.load();
    });
  }

  private async load(): Promise<void> {
    try {
      this.keys.set(await this.api.keys());
    } catch (error) {
      this.keys.update((k) => k ?? []);
      this.toasts.error(error);
    }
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
