import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucidePencil, LucidePlug, LucideSend, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { connectionSummary } from '../core/connection-summary';
import { fullDate } from '../core/format';
import { Session } from '../core/session';
import type { Connection } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

/** One connection, at /connections/:id: its settings, the events URL, a test send, and deleting it. */
@Component({
  selector: 'app-connection-detail',
  imports: [FormsModule, RouterLink, Badge, CopyButton, EmptyState, Modal, LucideArrowLeft, LucidePencil, LucidePlug, LucideSend, LucideTrash],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/connections"><svg lucideArrowLeft [size]="14"></svg>Conexiones</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Conexión no encontrada">
            <svg icon lucidePlug [size]="20"></svg>
            No existe en este proyecto, o se ha eliminado.
          </app-empty>
        </div>
      } @else if (connection(); as c) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ c.name }}</h1>
            <p>
              {{ c.providerLabel }} · {{ c.channel === 'sms' ? 'SMS' : 'Email' }}
              @if (c.pausedUntil) {
                · <app-badge tone="serious">En pausa</app-badge>
              }
            </p>
          </div>
          <div class="row">
            <button type="button" class="btn" (click)="testing.set(true)"><svg lucideSend [size]="14"></svg>Enviar prueba</button>
            <a class="btn" [routerLink]="['/connections', c.id, 'edit']"><svg lucidePencil [size]="14"></svg>Editar</a>
            <button type="button" class="btn btn-danger" (click)="removing.set(true)"><svg lucideTrash [size]="14"></svg>Eliminar</button>
          </div>
        </header>

        <div class="stack">
          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props">
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ c.id }}</code><app-copy [value]="c.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>Proveedor</dt>
                  <dd><span class="chip">{{ c.providerLabel }}</span></dd>
                </div>
                <div>
                  <dt>Orden</dt>
                  <dd>{{ c.priority === 0 ? 'Principal' : 'Respaldo ' + c.priority }}<span class="muted"> · se cambia desde la lista</span></dd>
                </div>
                <div>
                  <dt>Ajustes</dt>
                  <dd class="wrap">{{ summary(c) }}</dd>
                </div>
                @if (c.secretsSet.length) {
                  <div>
                    <dt>Secretos guardados</dt>
                    <dd class="wrap">
                      @for (s of c.secretsSet; track s) {
                        <span class="chip mono">{{ s }}</span>
                      }
                    </dd>
                  </div>
                }
                @if (c.pausedUntil) {
                  <div>
                    <dt>En pausa hasta</dt>
                    <dd>{{ full(c.pausedUntil) }}<span class="muted"> · falló varias veces seguidas</span></dd>
                  </div>
                }
                <div>
                  <dt>Creada</dt>
                  <dd>{{ full(c.createdAt) }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section class="card">
            <header class="card-head"><h2>Eventos del proveedor</h2></header>
            <div class="card-body">
              @if (c.webhooks.supported) {
                <div class="inbound">
                  <span class="label">URL de eventos</span>
                  <div class="secret"><code>{{ origin + c.inboundPath }}</code><app-copy [value]="origin + c.inboundPath" label="Copiar URL" /></div>
                  <span class="hint">{{ c.webhooks.help }}</span>
                </div>
              } @else {
                <p class="hint">{{ c.webhooks.help }}</p>
              }
            </div>
          </section>
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal [heading]="'Probar «' + (connection()?.name ?? '') + '»'" [open]="testing()" (closed)="testing.set(false)">
      <form (ngSubmit)="test()">
        @if (connection()?.channel === 'sms') {
          <p class="text-2 modal-lede">Se envía un SMS real por esta conexión, desde el número configurado en ella.</p>
          <div class="field">
            <label for="test-phone">Para</label>
            <input id="test-phone" class="input" type="tel" name="phone" required [(ngModel)]="testPhone" placeholder="+346****1222" />
            <span class="hint">En formato internacional, con el prefijo del país.</span>
          </div>
        } @else {
          <p class="text-2 modal-lede">Se envía un correo real por esta conexión. El remitente debe ser de un dominio verificado en el proveedor.</p>
          <div class="field">
            <label for="test-from">Remitente</label>
            <input id="test-from" class="input" type="email" name="from" required [(ngModel)]="testFrom" placeholder="no-reply@tudominio.com" />
          </div>
          <div class="field">
            <label for="test-to">Para</label>
            <input id="test-to" class="input" type="email" name="to" required [(ngModel)]="testTo" />
          </div>
        }
        <div class="modal-actions">
          <button type="button" class="btn" (click)="testing.set(false)">Cancelar</button>
          <button type="submit" class="btn btn-primary" [disabled]="busy()"><svg lucideSend [size]="14"></svg>Enviar prueba</button>
        </div>
      </form>
    </app-modal>

    <app-modal heading="Eliminar conexión" [open]="removing()" (closed)="removing.set(false)">
      <p class="text-2">
        Se borra <strong>{{ connection()?.name }}</strong> con sus credenciales. Los envíos en vivo pasarán a la siguiente conexión, y
        su URL de eventos dejará de funcionar.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Eliminar</button>
      </div>
    </app-modal>
  `,
})
export class ConnectionDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly origin = location.origin;
  protected readonly connection = signal<Connection | null>(null);
  protected readonly missing = signal(false);
  protected readonly testing = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = signal(false);
  protected readonly full = fullDate;
  protected readonly summary = connectionSummary;
  protected testFrom = '';
  protected testTo = inject(Session).user()?.email ?? '';
  protected testPhone = '';

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  /** The API lists connections but does not serve one by id, so it is picked from the list. */
  private async load(id: string): Promise<void> {
    this.connection.set(null);
    this.missing.set(false);
    try {
      const found = (await this.api.connections()).find((c) => c.id === id);
      if (found) {
        this.connection.set(found);
        const user = found.settings['username'];
        this.testFrom = user?.includes('@') ? user : '';
      } else this.missing.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async test(): Promise<void> {
    const c = this.connection();
    if (!c || this.busy()) return;
    this.busy.set(true);
    try {
      const sms = c.channel === 'sms';
      await this.api.testConnection(c.id, sms ? { to: this.testPhone.trim() } : { to: this.testTo.trim(), from: this.testFrom.trim() });
      this.testing.set(false);
      this.toasts.show(sms ? 'Prueba enviada: revisa el teléfono' : 'Prueba enviada: revisa la bandeja de entrada');
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const c = this.connection();
    if (!c || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.deleteConnection(c.id);
      this.toasts.show(`Conexión «${c.name}» eliminada`);
      await this.router.navigateByUrl('/connections');
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
