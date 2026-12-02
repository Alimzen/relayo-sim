import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideGlobe, LucideRefreshCw, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { timeAgo } from '../core/format';
import type { SendingDomain } from '../core/types';
import { Badge, CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

const PURPOSE: Record<string, string> = { dkim: 'DKIM', spf: 'SPF', dmarc: 'DMARC' };

/** One sending domain, at /domains/:id: the DNS records to publish, checking them, and removing the domain. */
@Component({
  selector: 'app-domain-detail',
  imports: [RouterLink, Badge, CopyButton, EmptyState, Modal, LucideArrowLeft, LucideGlobe, LucideRefreshCw, LucideTrash],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/domains"><svg lucideArrowLeft [size]="14"></svg>Dominios</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Dominio no encontrado">
            <svg icon lucideGlobe [size]="20"></svg>
            No existe en este proyecto, o se ha eliminado.
          </app-empty>
        </div>
      } @else if (domain(); as d) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ d.domain }}</h1>
            <p>
              <app-badge [tone]="d.verified ? 'good' : 'warning'">{{ d.verified ? 'Verificado' : 'Pendiente' }}</app-badge>
              @if (d.lastCheckedAt) {
                · Comprobado {{ ago(d.lastCheckedAt) }}
              }
            </p>
          </div>
          <div class="row">
            <button type="button" class="btn" (click)="verify()" [disabled]="busy()"><svg lucideRefreshCw [size]="14"></svg>Comprobar DNS</button>
            <button type="button" class="btn btn-danger" (click)="removing.set(true)"><svg lucideTrash [size]="14"></svg>Eliminar</button>
          </div>
        </header>

        <div class="stack">
          <section class="card">
            <header class="card-head"><h2>Registros DNS</h2></header>
            <div class="table-wrap">
              <table class="table records">
                <thead>
                  <tr>
                    <th>Registro</th>
                    <th>Tipo</th>
                    <th>Nombre</th>
                    <th>Valor</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of d.records; track r.purpose) {
                    <tr>
                      <td class="cell-main">{{ purpose(r.purpose) }}@if (!r.required) {<span class="muted"> (recomendado)</span>}</td>
                      <td class="mono">{{ r.type }}</td>
                      <td><div class="row"><code class="truncate">{{ r.host }}</code><app-copy [value]="r.host" label="Copiar nombre" /></div></td>
                      <td><div class="row"><code class="truncate record-value">{{ r.value }}</code><app-copy [value]="r.value" label="Copiar valor" /></div></td>
                      <td><app-badge [tone]="r.ok ? 'good' : r.required ? 'warning' : 'neutral'">{{ r.ok ? 'Encontrado' : 'No encontrado' }}</app-badge></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <footer class="card-foot">
              <span class="muted small">
                @if (d.relay; as relay) {
                  {{ relay.name }}: {{ relay.verified ? 'acepta el dominio.' : 'pendiente; lo comprueba con el mismo registro DKIM, unos minutos después de publicarlo.' }}
                }
                Si ya tienes un registro SPF, añade el <code>include:</code> al existente en vez de crear otro.
              </span>
            </footer>
          </section>

          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props">
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ d.id }}</code><app-copy [value]="d.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>Añadido</dt>
                  <dd>{{ ago(d.createdAt) }}</dd>
                </div>
                <div>
                  <dt>Verificado</dt>
                  <dd>{{ d.verifiedAt ? ago(d.verifiedAt) : 'Todavía no' }}</dd>
                </div>
              </dl>
            </div>
          </section>
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Eliminar dominio" [open]="removing()" (closed)="removing.set(false)">
      <p class="text-2">El envío de Relayo dejará de aceptar remitentes de <strong>{{ domain()?.domain }}</strong>.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Eliminar</button>
      </div>
    </app-modal>
  `,
})
export class DomainDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly domain = signal<SendingDomain | null>(null);
  protected readonly missing = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = signal(false);
  protected readonly ago = (value: string) => timeAgo(value);

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected purpose(value: string): string {
    return PURPOSE[value] ?? value;
  }

  /** The API lists domains but does not serve one by id, so it is picked from the list. */
  private async load(id: string): Promise<void> {
    this.domain.set(null);
    this.missing.set(false);
    try {
      const found = (await this.api.domains()).data.find((d) => d.id === id);
      if (found) this.domain.set(found);
      else this.missing.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async verify(): Promise<void> {
    const d = this.domain();
    if (!d || this.busy()) return;
    this.busy.set(true);
    try {
      const updated = await this.api.verifyDomain(d.id);
      this.domain.set(updated);
      this.toasts.show(updated.verified ? `${updated.domain} verificado` : 'Aún faltan registros: el DNS puede tardar unos minutos en propagarse');
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const d = this.domain();
    if (!d || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.deleteDomain(d.id);
      this.toasts.show(`Dominio «${d.domain}» eliminado`);
      await this.router.navigateByUrl('/domains');
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
