import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideTriangleAlert } from '@lucide/angular';
import { Api } from '../core/api';
import { Session } from '../core/session';
import type { KeyPermission } from '../core/types';
import { CopyButton, Toasts } from '../ui/ui';

/**
 * Creates an API key, at /keys/new. The secret is shown here once, right after creating it: it is never stored, so
 * it cannot be shown again from the key's page.
 */
@Component({
  selector: 'app-key-create',
  imports: [FormsModule, RouterLink, CopyButton, LucideArrowLeft, LucideTriangleAlert],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/keys"><svg lucideArrowLeft [size]="14"></svg>Claves de API</a>
      <header class="page-head">
        <div class="detail-title">
          <h1>{{ created() ? 'Clave creada' : 'Nueva clave de API' }}</h1>
          <p>Autentican la API HTTP y el SMTP del simulador. Usa una por entorno o aplicación.</p>
        </div>
      </header>

      <section class="card">
        @if (created(); as value) {
          <div class="card-body">
            <div class="callout"><svg lucideTriangleAlert [size]="15"></svg><span>Copia la clave ahora: no se volverá a mostrar.</span></div>
            <div class="field modal-gap">
              <span class="label">Clave de API</span>
              <div class="secret"><code>{{ value }}</code><app-copy [value]="value" label="Copiar clave" /></div>
            </div>
          </div>
          <footer class="card-foot">
            <button type="button" class="btn btn-primary btn-sm" (click)="done()">Hecho</button>
          </footer>
        } @else {
          <form (ngSubmit)="create()">
            <div class="card-body">
              <div class="field">
                <label for="key-name">Nombre</label>
                <input id="key-name" class="input" name="name" required [(ngModel)]="name" placeholder="Producción, CI, local…" />
              </div>
              <div class="field">
                <span class="label">Modo</span>
                <div class="segmented" role="group" aria-label="Modo de la clave">
                  <button type="button" [attr.aria-pressed]="mode === 'test'" (click)="mode = 'test'">Prueba</button>
                  <button type="button" [attr.aria-pressed]="mode === 'live'" (click)="mode = 'live'">En vivo</button>
                </div>
                <span class="hint">
                  {{ mode === 'test' ? 'rly_test_…: simula los envíos con los escenarios; no se entrega nada.' : 'rly_live_…: entrega de verdad por tus conexiones.' }}
                </span>
              </div>
              <div class="field">
                <label for="key-permission">Permisos</label>
                <select id="key-permission" class="select" name="permission" [(ngModel)]="permission">
                  <option value="full">Completos: enviar, consultar y configurar</option>
                  <option value="send">Solo enviar</option>
                  <option value="read">Solo consultar</option>
                </select>
                <span class="hint">Si una clave limitada se filtra, el daño también lo está.</span>
              </div>
              @if (permission === 'send') {
                <div class="field">
                  <label for="key-domains">Dominios del remitente <span class="muted">(opcional)</span></label>
                  <input id="key-domains" class="input" name="domains" [(ngModel)]="domains" placeholder="empresa.com, tienda.es" />
                  <span class="hint">Solo podrá enviar desde estos dominios (y sus subdominios). Vacío: desde cualquiera.</span>
                </div>
              }
            </div>
            <footer class="card-foot">
              <a class="btn btn-sm" routerLink="/keys">Cancelar</a>
              <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !name.trim()">Crear clave</button>
            </footer>
          </form>
        }
      </section>
    </div>
  `,
})
export class KeyCreatePage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly created = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected name = '';
  protected mode: 'test' | 'live' = inject(Session).mode();
  protected permission: KeyPermission = 'full';
  protected domains = '';

  protected async create(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const { apiKey } = await this.api.createKey({
        name: this.name.trim(),
        mode: this.mode,
        permission: this.permission,
        ...(this.permission === 'send' && this.domains.trim() && { allowedDomains: this.domains.trim() }),
      });
      this.created.set(apiKey);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected done(): void {
    void this.router.navigateByUrl('/keys');
  }
}
