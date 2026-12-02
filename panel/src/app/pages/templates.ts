import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideFileText, LucidePencil, LucidePlus, LucideTrash } from '@lucide/angular';
import { Api } from '../core/api';
import { timeAgo } from '../core/format';
import { templatePath } from '../core/template-ref';
import type { Template } from '../core/types';
import { EmptyState, Modal, Toasts } from '../ui/ui';

/**
 * Saved emails and SMS, sent with { template, variables }. Each one has its own pages: /templates/:alias to see it,
 * /templates/:alias/edit to change it and /templates/new to create one.
 */
@Component({
  selector: 'app-templates',
  imports: [RouterLink, EmptyState, Modal, LucideFileText, LucidePencil, LucidePlus, LucideTrash],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>Plantillas</h1>
          <p>
            Correos y SMS guardados con variables <code>{{ example }}</code>, condiciones <code>{{ condition }}</code> y listas
            <code>{{ loop }}</code>. Envíalos con <code>template</code> y <code>variables</code>, y cambia el contenido aquí sin
            desplegar tu aplicación.
          </p>
        </div>
        <a class="btn btn-primary" routerLink="/templates/new"><svg lucidePlus [size]="15"></svg>Nueva plantilla</a>
      </header>

      <section class="card">
        @if (templates() === null) {
          <div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div>
        } @else if (templates()!.length === 0) {
          <app-empty heading="Sin plantillas">
            <svg icon lucideFileText [size]="20"></svg>
            Guarda aquí tus correos de bienvenida, facturas o códigos de verificación, y envíalos solo con sus variables.
          </app-empty>
        } @else {
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>Alias</th><th>Canal</th><th>Variables</th><th>Cambiada</th><th><span class="sr-only">Acciones</span></th></tr>
              </thead>
              <tbody>
                @for (t of templates(); track t.id) {
                  <tr class="clickable" (click)="open(t)" tabindex="0" (keydown.enter)="open(t)">
                    <td class="cell-main">
                      <a class="row-link" [routerLink]="path(t)" (click)="$event.stopPropagation()"><code>{{ t.alias }}</code></a>
                      @if (t.name !== t.alias) {
                        <div class="muted small">{{ t.name }}</div>
                      }
                    </td>
                    <td><span class="chip">{{ t.channel === 'email' ? 'Email' : 'SMS' }}</span></td>
                    <td class="muted small">{{ t.variables.join(', ') || '—' }}</td>
                    <td class="nowrap muted small">{{ ago(t.updatedAt) }}</td>
                    <td class="nowrap">
                      <a class="icon-button" [routerLink]="path(t, 'edit')" (click)="$event.stopPropagation()" [attr.aria-label]="'Editar ' + t.alias" title="Editar">
                        <svg lucidePencil [size]="15"></svg>
                      </a>
                      <button type="button" class="icon-button" (click)="$event.stopPropagation(); removing.set(t)" [attr.aria-label]="'Eliminar ' + t.alias" title="Eliminar">
                        <svg lucideTrash [size]="15"></svg>
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    </div>

    <app-modal heading="Eliminar plantilla" [open]="!!removing()" (closed)="removing.set(null)">
      <p class="text-2">Los envíos con <code>template: "{{ removing()?.alias }}"</code> empezarán a fallar con un 404.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(null)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Eliminar</button>
      </div>
    </app-modal>
  `,
})
export class TemplatesPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly example = '{{nombre}}';
  protected readonly condition = '{{#if cliente.vip}}…{{/if}}';
  protected readonly loop = '{{#each pedidos}}…{{/each}}';
  protected readonly templates = signal<Template[] | null>(null);
  protected readonly removing = signal<Template | null>(null);
  protected readonly busy = signal(false);
  protected readonly ago = (value: string) => timeAgo(value);
  protected readonly path = templatePath;

  constructor() {
    void this.load();
  }

  protected open(t: Template): void {
    void this.router.navigate(templatePath(t));
  }

  protected async remove(): Promise<void> {
    const t = this.removing();
    if (!t || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.deleteTemplate(t.id);
      this.removing.set(null);
      this.toasts.show(`Plantilla «${t.alias}» eliminada`);
      await this.load();
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      this.templates.set(await this.api.templates());
    } catch (error) {
      this.templates.update((t) => t ?? []);
      this.toasts.error(error);
    }
  }
}
