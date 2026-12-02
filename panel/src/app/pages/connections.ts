import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowDown, LucideArrowUp, LucidePencil, LucidePlug, LucidePlus, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { connectionSummary } from '../core/connection-summary';
import type { Connection } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

@Component({
  selector: 'app-connections',
  imports: [
    RouterLink,
    Badge,
    CopyButton,
    EmptyState,
    Modal,
    LucideArrowDown,
    LucideArrowUp,
    LucidePencil,
    LucidePlug,
    LucidePlus,
    LucideTrash,
  ],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>Conexiones</h1>
          <p>
            Tus cuentas de proveedor para el modo en vivo. Las claves <code>rly_live_…</code> entregan por la primera de cada canal
            (email o SMS); si falla, prueban la siguiente. Las credenciales se guardan cifradas.
          </p>
        </div>
        <a class="btn btn-primary" routerLink="/connections/new"><svg lucidePlus [size]="15"></svg>Añadir conexión</a>
      </header>

      <section class="card">
        @if (connections() === null) {
          <div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div>
        } @else if (connections()!.length === 0) {
          <app-empty heading="Sin conexiones">
            <svg icon lucidePlug [size]="20"></svg>
            Conecta SES, SendGrid, Resend, Postmark, Mailgun, un servidor SMTP o Twilio para enviar de verdad con una clave
            <a routerLink="/keys">en vivo</a>. Mientras tanto, las claves de prueba siguen simulando.
          </app-empty>
        } @else {
          @for (group of groups(); track group.channel) {
            @if (groups().length > 1) {
              <h2 class="connection-group">{{ group.label }}</h2>
            }
          @for (c of group.items; track c.id; let i = $index; let last = $last) {
            <article class="connection">
              <div class="connection-order">
                <button type="button" class="icon-button" [disabled]="i === 0" (click)="move(group.items, i, -1)" aria-label="Subir"><svg lucideArrowUp [size]="14"></svg></button>
                <span class="connection-rank">{{ i + 1 }}</span>
                <button type="button" class="icon-button" [disabled]="last" (click)="move(group.items, i, 1)" aria-label="Bajar"><svg lucideArrowDown [size]="14"></svg></button>
              </div>
              <div>
                <div class="connection-title">
                  <a class="row-link" [routerLink]="['/connections', c.id]"><strong>{{ c.name }}</strong></a>
                  <span class="chip">{{ c.providerLabel }}</span>
                  <app-badge [tone]="i === 0 ? 'good' : 'neutral'">{{ i === 0 ? 'Principal' : 'Respaldo ' + i }}</app-badge>
                  @if (c.pausedUntil) {
                    <app-badge tone="serious" [attr.title]="'Falló varias veces seguidas: se prueba la última hasta ' + time(c.pausedUntil)">En pausa</app-badge>
                  }
                </div>
                <p class="connection-meta">{{ summary(c) }}</p>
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
              <div class="connection-actions">
                <a class="icon-button" [routerLink]="['/connections', c.id, 'edit']" title="Editar" [attr.aria-label]="'Editar ' + c.name"><svg lucidePencil [size]="15"></svg></a>
                <button type="button" class="icon-button" (click)="removing.set(c)" title="Eliminar" [attr.aria-label]="'Eliminar ' + c.name"><svg lucideTrash [size]="15"></svg></button>
              </div>
            </article>
          }
          }
        }
      </section>
    </div>

    <app-modal heading="Eliminar conexión" [open]="!!removing()" (closed)="removing.set(null)">
      <p class="text-2">
        Se borra <strong>{{ removing()?.name }}</strong> con sus credenciales. Los envíos en vivo pasarán a la siguiente conexión, y
        su URL de eventos dejará de funcionar.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(null)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Eliminar</button>
      </div>
    </app-modal>
  `,
})
export class ConnectionsPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly origin = location.origin;
  protected readonly connections = signal<Connection[] | null>(null);
  /** Each channel has its own failover order. */
  protected readonly groups = computed(() => {
    const all = this.connections() ?? [];
    return [
      { channel: 'email', label: 'Email', items: all.filter((c) => c.channel !== 'sms') },
      { channel: 'sms', label: 'SMS', items: all.filter((c) => c.channel === 'sms') },
    ].filter((g) => g.items.length);
  });
  protected readonly removing = signal<Connection | null>(null);
  protected readonly busy = signal(false);
  constructor() {
    void this.load();
  }

  protected readonly summary = connectionSummary;

  protected time(value: string): string {
    return new Date(value).toLocaleTimeString();
  }

  protected async move(group: Connection[], index: number, step: -1 | 1): Promise<void> {
    const list = [...group];
    const [item] = list.splice(index, 1);
    list.splice(index + step, 0, item!);
    const moved = new Set(list.map((c) => c.id));
    this.connections.update((all) => [...(all ?? []).filter((c) => !moved.has(c.id)), ...list]);
    await this.run(() => this.api.reorderConnections(list.map((c) => c.id)));
  }

  protected async remove(): Promise<void> {
    const connection = this.removing();
    if (!connection) return;
    await this.run(async () => {
      await this.api.deleteConnection(connection.id);
      this.removing.set(null);
      this.toasts.show(`Conexión «${connection.name}» eliminada`);
      await this.load();
    });
  }

  private async load(): Promise<void> {
    try {
      this.connections.set(await this.api.connections());
    } catch (error) {
      this.connections.update((c) => c ?? []);
      this.toasts.error(error);
    }
  }

  private async run(action: () => Promise<unknown>): Promise<void> {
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
