import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideInbox } from '@lucide/angular';
import { Api, ApiError } from '../core/api';
import { formatNumber, fullDate } from '../core/format';
import type { InboundEmail } from '../core/types';
import { EmailPreview } from '../ui/email-preview';
import { CopyButton, EmptyState, Toasts } from '../ui/ui';

/** One email the project received, at /inbox/:id: who sent it, what it answers, and its content. */
@Component({
  selector: 'app-inbox-detail',
  imports: [RouterLink, CopyButton, EmailPreview, EmptyState, LucideArrowLeft, LucideInbox],
  template: `
    <div class="page">
      <a class="breadcrumb" routerLink="/inbox"><svg lucideArrowLeft [size]="14"></svg>Recibidos</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Correo no encontrado">
            <svg icon lucideInbox [size]="20"></svg>
            No existe en este proyecto, o ya pasó su periodo de retención.
          </app-empty>
        </div>
      } @else if (email(); as e) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ e.subject || '(sin asunto)' }}</h1>
            <p>De {{ e.fromName || e.from }} · {{ full(e.createdAt) }}</p>
          </div>
        </header>

        <div class="stack">
          <section class="card">
            <header class="card-head"><h2>Detalles</h2></header>
            <div class="card-body">
              <dl class="props">
                <div>
                  <dt>Id</dt>
                  <dd><code class="truncate">{{ e.id }}</code><app-copy [value]="e.id" label="Copiar id" /></dd>
                </div>
                <div>
                  <dt>De</dt>
                  <dd>{{ e.fromName ? e.fromName + ' <' + e.from + '>' : e.from }}</dd>
                </div>
                <div>
                  <dt>Para</dt>
                  <dd>{{ e.to.join(', ') }}</dd>
                </div>
                @if (e.cc?.length) {
                  <div>
                    <dt>Cc</dt>
                    <dd>{{ e.cc!.join(', ') }}</dd>
                  </div>
                }
                @if (e.replyTo; as r) {
                  <div>
                    <dt>Responde a</dt>
                    <dd><a [routerLink]="['/messages', r.relayoId]"><code>{{ r.relayoId }}</code></a></dd>
                  </div>
                }
                <div>
                  <dt>Recibido</dt>
                  <dd>{{ full(e.createdAt) }} · {{ format(e.size) }} bytes</dd>
                </div>
                @if (e.attachments.length) {
                  <div>
                    <dt>Adjuntos</dt>
                    <dd>{{ attachments(e) }}</dd>
                  </div>
                }
              </dl>
            </div>
          </section>

          <section class="card">
            <header class="card-head"><h2>Contenido</h2></header>
            <div class="card-body">
              @if (e.html) {
                <app-email-preview [html]="e.html" />
              } @else {
                <pre class="delivery-pre">{{ e.text || '(sin texto)' }}</pre>
              }
            </div>
          </section>
        </div>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>
  `,
})
export class InboxDetailPage {
  readonly id = input.required<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly email = signal<InboundEmail | null>(null);
  protected readonly missing = signal(false);
  protected readonly format = formatNumber;
  protected readonly full = fullDate;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected attachments(e: InboundEmail): string {
    return e.attachments.map((a) => `${a.filename} (${formatNumber(a.size)} bytes)`).join(', ');
  }

  private async load(id: string): Promise<void> {
    this.email.set(null);
    this.missing.set(false);
    try {
      this.email.set(await this.api.inboundEmail(id));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) this.toasts.error(error);
      this.missing.set(true);
    }
  }
}
