import { Component, computed, effect, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideCircleAlert, LucideInfo, LucideTriangleAlert } from '@lucide/angular';
import { checkEmail, type EmailDesign } from '../core/email-design';
import { fill, variablesIn } from '../core/template-engine';
import type { TemplatePreview } from '../core/types';
import { EmailPreview } from './email-preview';
import { CopyButton } from './ui';

/** What the preview needs of a template, saved or being edited. */
export interface PreviewDraft {
  alias: string;
  channel: 'email' | 'sms';
  subject: string;
  html: string;
  text: string;
  body: string;
  design: EmailDesign | null;
}

/**
 * A template filled with sample values, with the same rules as the server, so it follows every keystroke. Used by
 * the editor and by the template's page. The sample values are the viewer's own and are never saved.
 */
@Component({
  selector: 'app-template-preview',
  imports: [FormsModule, CopyButton, EmailPreview, LucideCircleAlert, LucideInfo, LucideTriangleAlert],
  template: `
    <section class="card">
      <header class="card-head"><h2>Vista previa</h2></header>
      <div class="card-body">
        @if (syntaxError()) {
          <p class="hint danger-text" role="alert">{{ syntaxError() }}</p>
        }
        @if (variables().length) {
          <div class="field">
            <label for="t-vars">Valores de ejemplo</label>
            <textarea id="t-vars" class="input textarea mono" name="vars" rows="4" [ngModel]="sample()" (ngModelChange)="onSample($event)"></textarea>
            @if (sampleError()) {
              <span class="hint danger-text">{{ sampleError() }}</span>
            } @else if (missing().length) {
              <span class="hint">Sin valor: {{ missing().join(', ') }}. Un envío sin ellas se rechaza.</span>
            }
          </div>
        }
        @if (draft().channel === 'email') {
          <p class="preview-subject"><span class="muted">Asunto:</span> {{ rendered().subject }}</p>
          @if (rendered().html) {
            <app-email-preview [html]="rendered().html!" />
          } @else {
            <pre class="delivery-pre">{{ rendered().text }}</pre>
          }
          @if (checks().length) {
            <p class="label template-snippet-label">Antes de enviar</p>
            <ul class="checks">
              @for (c of checks(); track c.text) {
                <li [class]="'check-' + c.level">
                  @switch (c.level) {
                    @case ('error') {
                      <svg lucideCircleAlert [size]="15" aria-label="Error"></svg>
                    }
                    @case ('warning') {
                      <svg lucideTriangleAlert [size]="15" aria-label="Aviso"></svg>
                    }
                    @default {
                      <svg lucideInfo [size]="15" aria-label="Consejo"></svg>
                    }
                  }
                  <span>{{ c.text }}</span>
                </li>
              }
            </ul>
          }
        } @else {
          <div class="sms-bubble">{{ rendered().body }}</div>
        }
        <p class="label template-snippet-label">Envío</p>
        <div class="secret snippet"><code>{{ snippet() }}</code><app-copy [value]="snippet()" label="Copiar" /></div>
      </div>
    </section>
  `,
})
export class TemplatePreviewCard {
  readonly draft = input.required<PreviewDraft>();
  /** Raise it after editing the draft in place, so the preview is computed again. */
  readonly version = input(0);
  protected readonly sample = signal('{}');
  protected readonly sampleError = signal('');

  /** The draft's variables, in order of first use. */
  protected readonly variables = computed(() => {
    this.version();
    const d = this.draft();
    return variablesIn(d.subject, d.html, d.text, d.body);
  });

  protected readonly preview = computed<TemplatePreview & { error?: string }>(() => {
    this.version();
    const d = this.draft();
    const values = parseValues(this.sample()) ?? {};
    const missing = new Set<string>();
    // The sample starts with every variable empty, and the unsubscribe link is filled when a real email goes out.
    const sample = { unsubscribe_url: '#', ...values };
    const options = { emptyIsMissing: true };
    try {
      const rendered =
        d.channel === 'sms'
          ? { body: fill(d.body, sample, false, missing, options) }
          : {
              subject: fill(d.subject, sample, false, missing, options),
              ...(d.html && { html: fill(d.html, sample, true, missing, options) }),
              ...(d.text && { text: fill(d.text, sample, false, missing, options) }),
            };
      return { rendered, missing: [...missing] };
    } catch (error) {
      // A block half-typed: the message says what is wrong, and the last good preview is not kept.
      return { rendered: {}, missing: [], error: error instanceof Error ? error.message : String(error) };
    }
  });
  protected readonly syntaxError = computed(() => this.preview().error ?? '');
  protected readonly rendered = computed(() => this.preview().rendered as { subject?: string; html?: string; text?: string; body?: string });
  protected readonly missing = computed(() => this.preview().missing);
  protected readonly checks = computed(() => {
    this.version();
    const d = this.draft();
    return d.channel === 'email' ? checkEmail(d.subject, d.html, d.design) : [];
  });

  protected readonly snippet = computed(() => {
    const values = parseValues(this.sample()) ?? {};
    const alias = this.draft().alias.trim() || 'alias';
    return this.draft().channel === 'sms'
      ? `relayo.sms.send({ to: { address: '+346****1222' }, template: '${alias}', variables: ${JSON.stringify(values)} })`
      : `POST /v1/messages { "from": "…", "to": ["…"], "template": "${alias}", "variables": ${JSON.stringify(values)} }`;
  });

  constructor() {
    // New variables of the template show up in the sample, empty, so they can be given a value.
    effect(() => {
      const names = this.variables();
      untracked(() => this.seed(names));
    });
  }

  protected onSample(text: string): void {
    this.sample.set(text);
    this.sampleError.set(parseValues(text) ? '' : 'Los valores deben ser un objeto JSON, como {"nombre": "Ana"}');
  }

  private seed(names: string[]): void {
    const values = parseValues(this.sample());
    if (!values) return;
    const added = names.filter((v) => !v.includes('.') && v !== 'unsubscribe_url' && !(v in values));
    if (added.length) this.sample.set(JSON.stringify({ ...values, ...Object.fromEntries(added.map((v) => [v, ''])) }, null, 2));
  }
}

/** The sample as an object, or nothing when it is not valid JSON of that shape. */
function parseValues(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text || '{}');
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
