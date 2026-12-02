import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideFileText, LucidePencil, LucideSend, LucideTrash } from '@lucide/angular';
import { Api, ApiError } from '../core/api';
import { readDesign } from '../core/email-design';
import { fullDate, timeAgo } from '../core/format';
import { templatePath } from '../core/template-ref';
import type { Template } from '../core/types';
import { TemplatePreviewCard, type PreviewDraft } from '../ui/template-preview';
import { CopyButton, EmptyState, Modal, Toasts } from '../ui/ui';

/** One template, at /templates/:ref (its alias): what it is, how it looks filled in, and what can be done with it. */
@Component({
  selector: 'app-template-detail',
  imports: [RouterLink, CopyButton, EmptyState, Modal, TemplatePreviewCard, LucideArrowLeft, LucideFileText, LucidePencil, LucideSend, LucideTrash],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/templates"><svg lucideArrowLeft [size]="14"></svg>Plantillas</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Plantilla no encontrada">
            <svg icon lucideFileText [size]="20"></svg>
            No existe en este proyecto, o se ha borrado.
          </app-empty>
        </div>
      } @else if (template(); as t) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ t.name }}</h1>
            <p><code>{{ t.alias }}</code> · {{ t.channel === 'email' ? 'Email' : 'SMS' }} · cambiada {{ ago(t.updatedAt) }}</p>
          </div>
          <div class="row">
            <a class="btn" routerLink="/send" [queryParams]="{ template: t.alias }"><svg lucideSend [size]="14"></svg>Enviar prueba</a>
            <a class="btn" [routerLink]="edit()"><svg lucidePencil [size]="14"></svg>Editar</a>
            <button type="button" class="btn btn-danger" (click)="removing.set(true)"><svg lucideTrash [size]="14"></svg>Eliminar</button>
          </div>
        </header>

        <div class="template-editor">
          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props">
                <div>
                  <dt>Alias</dt>
                  <dd><code>{{ t.alias }}</code><app-copy [value]="t.alias" label="Copiar alias" /></dd>
                </div>
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ t.id }}</code><app-copy [value]="t.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>Canal</dt>
                  <dd>{{ t.channel === 'email' ? 'Email' : 'SMS' }}</dd>
                </div>
                @if (t.channel === 'email') {
                  <div>
                    <dt>Editor</dt>
                    <dd>{{ t.design ? 'Visual' : 'HTML' }}</dd>
                  </div>
                }
                <div>
                  <dt>Variables</dt>
                  <dd class="wrap">
                    @for (v of variables(); track v) {
                      <span class="chip mono">{{ v }}</span>
                    } @empty {
                      <span class="muted">Ninguna</span>
                    }
                  </dd>
                </div>
                <div>
                  <dt>Creada</dt>
                  <dd>{{ full(t.createdAt) }}</dd>
                </div>
                <div>
                  <dt>Cambiada</dt>
                  <dd>{{ full(t.updatedAt) }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <app-template-preview [draft]="draft()" />
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Eliminar plantilla" [open]="removing()" (closed)="removing.set(false)">
      <p class="text-2">Los envíos con <code>template: "{{ template()?.alias }}"</code> empezarán a fallar con un 404.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="removing.set(false)">Cancelar</button>
        <button type="button" class="btn btn-danger" (click)="remove()" [disabled]="busy()">Eliminar</button>
      </div>
    </app-modal>
  `,
})
export class TemplateDetailPage {
  /** The alias from the address (or the id, for the one alias the creation page takes). */
  readonly ref = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly template = signal<Template | null>(null);
  protected readonly missing = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = signal(false);
  protected readonly ago = (value: string) => timeAgo(value);
  protected readonly full = fullDate;
  protected readonly edit = computed(() => {
    const t = this.template();
    return t ? templatePath(t, 'edit') : ['/templates'];
  });
  protected readonly variables = computed(() => (this.template()?.variables ?? []).filter((v) => v !== 'unsubscribe_url'));
  protected readonly draft = computed<PreviewDraft>(() => {
    const t = this.template();
    return {
      alias: t?.alias ?? '',
      channel: t?.channel ?? 'email',
      subject: t?.subject ?? '',
      html: t?.html ?? '',
      text: t?.text ?? '',
      body: t?.body ?? '',
      design: readDesign(t?.design),
    };
  });

  constructor() {
    // The same page serves every template: it loads again when the address changes.
    effect(() => {
      const ref = this.ref();
      untracked(() => void this.load(ref));
    });
  }

  private async load(ref: string): Promise<void> {
    this.template.set(null);
    this.missing.set(false);
    try {
      this.template.set(await this.api.template(ref));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected async remove(): Promise<void> {
    const t = this.template();
    if (!t || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.deleteTemplate(t.id);
      this.toasts.show(`Plantilla «${t.alias}» eliminada`);
      await this.router.navigateByUrl('/templates');
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
