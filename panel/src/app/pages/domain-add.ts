import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft } from '@lucide/angular';
import { Api } from '../core/api';
import { Toasts } from '../ui/ui';

/** Adds a sending domain, at /domains/new; it continues in the domain's own page, where its DNS records are. */
@Component({
  selector: 'app-domain-add',
  imports: [FormsModule, RouterLink, LucideArrowLeft],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/domains"><svg lucideArrowLeft [size]="14"></svg>Dominios</a>
      <header class="page-head">
        <div class="detail-title">
          <h1>Añadir dominio</h1>
          <p>El dominio desde el que envías, el de tu dirección de remitente. Después publicas sus registros DNS.</p>
        </div>
      </header>
      <form class="card" (ngSubmit)="add()">
        <div class="card-body">
          <div class="field">
            <label for="domain">Dominio</label>
            <input id="domain" class="input" name="domain" required [(ngModel)]="domain" placeholder="tudominio.com" autocomplete="off" />
          </div>
        </div>
        <footer class="card-foot">
          <a class="btn btn-sm" routerLink="/domains">Cancelar</a>
          <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy() || !domain.trim()">Añadir dominio</button>
        </footer>
      </form>
    </div>
  `,
})
export class DomainAddPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly busy = signal(false);
  protected domain = '';

  protected async add(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const added = await this.api.addDomain(this.domain.trim());
      this.toasts.show(`Dominio «${added.domain}» añadido`);
      await this.router.navigate(['/domains', added.id]);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
