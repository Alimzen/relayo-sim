import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideGlobe, LucidePlus } from '@lucide/angular';
import { Api } from '../core/api';
import { timeAgo } from '../core/format';
import type { SendingDomain } from '../core/types';
import { Badge, EmptyState, Toasts } from '../ui/ui';

@Component({
  selector: 'app-domains',
  imports: [RouterLink, Badge, EmptyState, LucideGlobe, LucidePlus],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>Dominios</h1>
          <p>
            Para enviar con el envío de Relayo, sin proveedor propio: Relayo firma tus correos con DKIM para tu dominio, que
            demuestras con unos registros DNS.
          </p>
        </div>
        @if (available() !== false) {
          <a class="btn btn-primary" routerLink="/domains/new"><svg lucidePlus [size]="15"></svg>Añadir dominio</a>
        }
      </header>

      @if (available() === false) {
        <div class="callout callout-info">
          Este servidor no ofrece el envío de Relayo. Usa una <a routerLink="/connections">conexión</a> con tu propio proveedor.
        </div>
      } @else {
        <div class="stack">
          @switch (access()) {
            @case ('approved') {
              <div class="callout callout-good">
                El envío de Relayo está aprobado para este proyecto. Verifica tu dominio y actívalo en
                <a routerLink="/connections">Conexiones</a> (proveedor «Envío de Relayo»).
              </div>
            }
            @case ('requested') {
              <div class="callout">Tu solicitud del envío de Relayo está pendiente de revisión. Mientras tanto, ya puedes preparar tu dominio.</div>
            }
            @case ('denied') {
              <div class="callout callout-critical">
                La solicitud del envío de Relayo fue rechazada. Puedes enviar con tu propio proveedor desde
                <a routerLink="/connections">Conexiones</a>.
              </div>
            }
            @default {
              <div class="card card-pad row access-request">
                <p class="text-2">
                  El envío de Relayo se revisa por proyecto antes de activarlo, para proteger la reputación que comparten todos
                  sus usuarios. Pídelo y prepara tu dominio mientras tanto.
                </p>
                <button type="button" class="btn btn-primary" (click)="request()" [disabled]="busy()">Solicitar el envío de Relayo</button>
              </div>
            }
          }
          @if (domains() === null) {
            <div class="card card-pad stack"><div class="skeleton"></div></div>
          } @else if (domains()!.length === 0) {
            <div class="card">
              <app-empty heading="Sin dominios">
                <svg icon lucideGlobe [size]="20"></svg>
                Añade el dominio desde el que envías (el de tu dirección de remitente) y publica sus registros DNS.
              </app-empty>
            </div>
          } @else {
            <section class="card">
              <div class="table-wrap">
                <table class="table">
                  <thead>
                    <tr><th>Dominio</th><th>Estado</th><th>Registros</th><th class="hide-sm">Comprobado</th></tr>
                  </thead>
                  <tbody>
                    @for (d of domains(); track d.id) {
                      <tr class="clickable" (click)="open(d)" tabindex="0" (keydown.enter)="open(d)">
                        <td class="cell-main"><a class="row-link" [routerLink]="['/domains', d.id]" (click)="$event.stopPropagation()">{{ d.domain }}</a></td>
                        <td><app-badge [tone]="d.verified ? 'good' : 'warning'">{{ d.verified ? 'Verificado' : 'Pendiente' }}</app-badge></td>
                        <td class="muted small">{{ found(d) }} de {{ d.records.length }} encontrados</td>
                        <td class="hide-sm muted nowrap">{{ d.lastCheckedAt ? ago(d.lastCheckedAt) : 'Nunca' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>
          }
        </div>
      }
    </div>
  `,
})
export class DomainsPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly domains = signal<SendingDomain[] | null>(null);
  protected readonly available = signal<boolean | null>(null);
  protected readonly access = signal<'requested' | 'approved' | 'denied' | null>(null);
  protected readonly busy = signal(false);
  protected readonly ago = (value: string) => timeAgo(value);

  constructor() {
    void this.load();
  }

  protected open(d: SendingDomain): void {
    void this.router.navigate(['/domains', d.id]);
  }

  protected found(d: SendingDomain): number {
    return d.records.filter((r) => r.ok).length;
  }

  protected async request(): Promise<void> {
    await this.run(async () => {
      const { access } = await this.api.requestManagedAccess();
      this.access.set(access);
      this.toasts.show(access === 'approved' ? 'Envío de Relayo aprobado' : 'Solicitud enviada: te avisaremos al revisarla');
    });
  }

  private async load(): Promise<void> {
    try {
      const { available, access, data } = await this.api.domains();
      this.available.set(available);
      this.access.set(access);
      this.domains.set(data);
    } catch (error) {
      this.domains.update((d) => d ?? []);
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
