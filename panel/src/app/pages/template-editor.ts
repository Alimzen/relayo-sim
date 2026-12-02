import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideFileText } from '@lucide/angular';
import { Api, ApiError } from '../core/api';
import { defaultDesign, designText, readDesign, renderDesign, type EmailDesign } from '../core/email-design';
import { templatePath } from '../core/template-ref';
import type { Template } from '../core/types';
import { DesignEditor } from '../ui/design-editor';
import { TemplatePreviewCard, type PreviewDraft } from '../ui/template-preview';
import { EmptyState, Modal, Toasts } from '../ui/ui';

type Draft = PreviewDraft & { name: string };

const EMPTY: Draft = { alias: '', name: '', channel: 'email', subject: '', html: '', text: '', body: '', design: null };

/**
 * Creates a template (/templates/new) or edits one (/templates/:ref/edit). Leaving with unsaved changes asks first:
 * a link or the back button is easy to press by mistake now that the editor has an address.
 */
@Component({
  selector: 'app-template-editor',
  imports: [FormsModule, RouterLink, DesignEditor, EmptyState, Modal, TemplatePreviewCard, LucideArrowLeft, LucideFileText],
  template: `
    <div class="page">
      <a class="breadcrumb" [routerLink]="back()"><svg lucideArrowLeft [size]="14"></svg>{{ original() ? original()!.name : 'Plantillas' }}</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Plantilla no encontrada">
            <svg icon lucideFileText [size]="20"></svg>
            No existe en este proyecto, o se ha borrado.
          </app-empty>
        </div>
      } @else if (loaded()) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ original() ? 'Editar «' + original()!.alias + '»' : 'Nueva plantilla' }}</h1>
            <p>
              Variables <code>{{ example }}</code>, condiciones <code>{{ condition }}</code> y listas <code>{{ loop }}</code>.
              Los envíos con esta plantilla usan el contenido nuevo desde que la guardas.
            </p>
          </div>
        </header>

        <form class="template-editor" (ngSubmit)="save()">
          <section class="card">
            <header class="card-head">
              <h2>Contenido</h2>
              @if (!original()) {
                <div class="segmented" role="group" aria-label="Canal">
                  <button type="button" [attr.aria-pressed]="draft.channel === 'email'" (click)="draft.channel = 'email'; refresh()">Email</button>
                  <button type="button" [attr.aria-pressed]="draft.channel === 'sms'" (click)="draft.channel = 'sms'; refresh()">SMS</button>
                </div>
              }
            </header>
            <div class="card-body">
              <div class="two-col">
                <div class="field">
                  <label for="t-alias">Alias</label>
                  <input id="t-alias" class="input mono" name="alias" required [(ngModel)]="draft.alias" (ngModelChange)="refresh()" placeholder="bienvenida" />
                  <span class="hint">El nombre con el que la envías: minúsculas, números, «-» y «_». Si lo cambias, cambia también su dirección.</span>
                </div>
                <div class="field">
                  <label for="t-name">Nombre <span class="muted">(opcional)</span></label>
                  <input id="t-name" class="input" name="name" [(ngModel)]="draft.name" placeholder="Correo de bienvenida" />
                </div>
              </div>
              @if (draft.channel === 'email') {
                <div class="field">
                  <label for="t-subject">Asunto</label>
                  <input id="t-subject" class="input" name="subject" required [(ngModel)]="draft.subject" (ngModelChange)="refresh()" />
                </div>
                <div class="field">
                  <span class="label">Contenido</span>
                  <div class="segmented" role="group" aria-label="Editor">
                    <button type="button" [attr.aria-pressed]="!!draft.design" (click)="toVisual()">Visual</button>
                    <button type="button" [attr.aria-pressed]="!draft.design" (click)="toHtml()">HTML</button>
                  </div>
                </div>
                @if (draft.design) {
                  <app-design-editor [design]="draft.design" (changed)="onDesign($event)" />
                } @else {
                  <div class="field">
                    <label for="t-html">HTML</label>
                    <textarea id="t-html" class="input textarea mono" name="html" rows="10" [(ngModel)]="draft.html" (ngModelChange)="refresh()"></textarea>
                    <span class="hint">
                      Las variables se escapan; usa <code>{{ raw }}</code> para insertar HTML tal cual. Para partes opcionales y listas:
                      <code>{{ condition }}</code> (con <code>{{ otherwise }}</code>, comparaciones como <code>plan == 'pro'</code>,
                      <code>and</code>, <code>or</code>, <code>not</code>) y <code>{{ loop }}</code> (con <code>{{ item }}</code>,
                      <code>{{ position }}</code>).
                    </span>
                  </div>
                  <div class="field">
                    <label for="t-text">Texto <span class="muted">(recomendado, para clientes sin HTML)</span></label>
                    <textarea id="t-text" class="input textarea" name="text" rows="5" [(ngModel)]="draft.text" (ngModelChange)="refresh()"></textarea>
                  </div>
                }
              } @else {
                <div class="field">
                  <label for="t-body">Mensaje</label>
                  <textarea id="t-body" class="input textarea" name="body" rows="4" maxlength="1600" required [(ngModel)]="draft.body" (ngModelChange)="refresh()"></textarea>
                </div>
              }
            </div>
            <footer class="card-foot">
              <a class="btn btn-sm" [routerLink]="back()">Cancelar</a>
              <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy()">Guardar</button>
            </footer>
          </section>

          <app-template-preview [draft]="draft" [version]="version()" />
        </form>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>

    <app-modal heading="Pasar al editor visual" [open]="replacing()" (closed)="replacing.set(false)">
      <p class="text-2">El editor visual empieza con un diseño nuevo y sustituye el HTML y el texto que tienes ahora.</p>
      <div class="modal-actions">
        <button type="button" class="btn" (click)="replacing.set(false)">Cancelar</button>
        <button type="button" class="btn btn-primary" (click)="startVisual()">Empezar en visual</button>
      </div>
    </app-modal>
  `,
})
export class TemplateEditorPage {
  /** From the address; absent when creating. */
  readonly ref = input<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly example = '{{nombre}}';
  protected readonly raw = '{{{html}}}';
  protected readonly condition = '{{#if cliente.vip}}…{{/if}}';
  protected readonly otherwise = '{{else}}';
  protected readonly loop = '{{#each pedidos}}…{{/each}}';
  protected readonly item = '{{producto}}';
  protected readonly position = '{{@number}}';
  /** The saved template, when editing. */
  protected readonly original = signal<Template | null>(null);
  protected readonly loaded = signal(false);
  protected readonly missing = signal(false);
  protected readonly replacing = signal(false);
  protected readonly busy = signal(false);
  protected draft: Draft = { ...EMPTY };
  protected readonly version = signal(0);
  /** Where Cancel goes: the template's page, or the list when creating. */
  protected readonly back = computed(() => {
    const t = this.original();
    return t ? templatePath(t) : ['/templates'];
  });
  private snapshot = '';
  private saved = false;

  constructor() {
    effect(() => {
      const ref = this.ref();
      untracked(() => void this.start(ref));
    });
  }

  /** Asked by the router before leaving: with unsaved edits, the person decides. */
  canLeave(): boolean {
    if (!this.loaded() || this.saved || this.fingerprint() === this.snapshot) return true;
    return window.confirm('Tienes cambios sin guardar. ¿Salir sin guardarlos?');
  }

  private async start(ref: string | undefined): Promise<void> {
    this.loaded.set(false);
    this.missing.set(false);
    this.saved = false;
    if (!ref) {
      // New emails start in the visual editor.
      this.original.set(null);
      this.draft = { ...EMPTY };
      this.useDesign(defaultDesign());
      this.ready();
      return;
    }
    try {
      const t = await this.api.template(ref);
      this.original.set(t);
      this.draft = {
        alias: t.alias,
        name: t.name,
        channel: t.channel,
        subject: t.subject ?? '',
        html: t.html ?? '',
        text: t.text ?? '',
        body: t.body ?? '',
        design: readDesign(t.design),
      };
      this.ready();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) this.toasts.error(error);
      this.missing.set(true);
    }
  }

  private ready(): void {
    this.snapshot = this.fingerprint();
    this.version.update((v) => v + 1);
    this.loaded.set(true);
  }

  private fingerprint(): string {
    return JSON.stringify(this.draft);
  }

  /** Builds the HTML and the text from the design, at every change. */
  protected onDesign(design: EmailDesign): void {
    this.useDesign(design);
    this.refresh();
  }

  protected toVisual(): void {
    if (this.draft.design) return;
    if (this.draft.html.trim() || this.draft.text.trim()) this.replacing.set(true);
    else this.startVisual();
  }

  protected startVisual(): void {
    this.replacing.set(false);
    this.onDesign(defaultDesign());
  }

  /** From now on the HTML is edited by hand, starting from what the design produced. */
  protected toHtml(): void {
    this.draft = { ...this.draft, design: null };
    this.refresh();
  }

  private useDesign(design: EmailDesign): void {
    this.draft = { ...this.draft, design, html: renderDesign(design), text: designText(design) };
  }

  /** The draft changed in place: the preview computes again. */
  protected refresh(): void {
    this.version.update((v) => v + 1);
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    const d = this.draft;
    const body: Record<string, unknown> =
      d.channel === 'sms'
        ? { alias: d.alias, name: d.name, channel: d.channel, body: d.body }
        : { alias: d.alias, name: d.name, channel: d.channel, subject: d.subject, html: d.html, text: d.text, design: d.design };
    try {
      const current = this.original();
      const saved = current ? await this.api.updateTemplate(current.id, body) : await this.api.createTemplate(body);
      this.saved = true;
      this.toasts.show(`Plantilla «${saved.alias}» guardada`);
      await this.router.navigate(templatePath(saved));
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
