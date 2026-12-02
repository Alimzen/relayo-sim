import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucidePlug } from '@lucide/angular';
import { Api } from '../core/api';
import type { Connection, Provider } from '../core/types';
import { EmptyState, Toasts } from '../ui/ui';

/**
 * Adds a connection (/connections/new) or edits one (/connections/:id/edit). Leaving with unsaved changes asks
 * first, since the credentials typed here are easy to lose to a stray link.
 */
@Component({
  selector: 'app-connection-form',
  imports: [FormsModule, RouterLink, EmptyState, LucideArrowLeft, LucidePlug],
  template: `
    <div class="page">
      <a class="breadcrumb" [routerLink]="back()"><svg lucideArrowLeft [size]="14"></svg>{{ editing() ? editing()!.name : 'Conexiones' }}</a>

      @if (missing()) {
        <div class="card">
          <app-empty heading="Conexión no encontrada">
            <svg icon lucidePlug [size]="20"></svg>
            No existe en este proyecto, o se ha eliminado.
          </app-empty>
        </div>
      } @else if (loaded()) {
        <header class="page-head">
          <div class="detail-title">
            <h1 class="truncate">{{ editing() ? 'Editar «' + editing()!.name + '»' : 'Añadir conexión' }}</h1>
            <p>Las credenciales se guardan cifradas. Los campos secretos vacíos conservan el valor guardado.</p>
          </div>
        </header>

        <form class="card" (ngSubmit)="save()">
          <div class="card-body">
            @if (!editing()) {
              <div class="field">
                <label for="provider">Proveedor</label>
                <select id="provider" class="select" name="provider" [ngModel]="providerName()" (ngModelChange)="pick($event)">
                  @for (p of providers(); track p.name) {
                    <option [value]="p.name">{{ p.label }}</option>
                  }
                </select>
              </div>
            }
            <div class="field">
              <label for="name">Nombre</label>
              <input id="name" class="input" name="name" [(ngModel)]="name" [placeholder]="spec()?.label ?? ''" />
            </div>
            @if (spec()?.name === 'managed') {
              <p class="callout callout-info">
                Relayo envía por su propio servidor, firmando con DKIM tu dominio. Antes de enviar, verifica el dominio de tu
                remitente en <a routerLink="/domains">Dominios</a>.
              </p>
            }
            @for (f of spec()?.fields ?? []; track f.key) {
              <div class="field">
                <label [for]="'f-' + f.key">{{ f.label }}@if (!f.required) {<span class="muted"> (opcional)</span>}</label>
                @if (f.options) {
                  <select class="select" [id]="'f-' + f.key" [name]="f.key" [(ngModel)]="values[f.key]">
                    <option value="">Por defecto</option>
                    @for (o of f.options; track o) {
                      <option [value]="o">{{ o }}</option>
                    }
                  </select>
                } @else {
                  <input
                    class="input"
                    [class.mono]="f.secret"
                    [id]="'f-' + f.key"
                    [name]="f.key"
                    [type]="f.secret ? 'password' : 'text'"
                    autocomplete="off"
                    [(ngModel)]="values[f.key]"
                    [placeholder]="f.secret && editing()?.secretsSet?.includes(f.key) ? '•••••••• (sin cambios)' : (f.placeholder ?? '')"
                  />
                }
                @if (f.help) {
                  <span class="hint">{{ f.help }}</span>
                }
              </div>
            }
          </div>
          <footer class="card-foot">
            <a class="btn btn-sm" [routerLink]="back()">Cancelar</a>
            <button type="submit" class="btn btn-primary btn-sm" [disabled]="busy()">{{ editing() ? 'Guardar' : 'Añadir conexión' }}</button>
          </footer>
        </form>
      } @else {
        <div class="card"><div class="card-body stack"><div class="skeleton"></div><div class="skeleton"></div></div></div>
      }
    </div>
  `,
})
export class ConnectionFormPage {
  /** From the address; absent when adding. */
  readonly id = input<string>();
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  protected readonly providers = signal<Provider[]>([]);
  protected readonly providerName = signal('');
  protected readonly editing = signal<Connection | null>(null);
  protected readonly loaded = signal(false);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly spec = computed(() => {
    const provider = this.editing()?.provider ?? this.providerName();
    return this.providers().find((p) => p.name === provider);
  });
  /** Where Cancel goes: the connection's page, or the list when adding. */
  protected readonly back = computed(() => {
    const c = this.editing();
    return c ? ['/connections', c.id] : ['/connections'];
  });
  protected name = '';
  protected values: Record<string, string> = {};
  private snapshot = '';
  private saved = false;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.start(id));
    });
  }

  /** Asked by the router before leaving: with unsaved edits, the person decides. */
  canLeave(): boolean {
    if (!this.loaded() || this.saved || this.fingerprint() === this.snapshot) return true;
    return window.confirm('Tienes cambios sin guardar. ¿Salir sin guardarlos?');
  }

  private fingerprint(): string {
    return JSON.stringify([this.providerName(), this.name, this.values]);
  }

  private async start(id: string | undefined): Promise<void> {
    this.loaded.set(false);
    this.missing.set(false);
    this.saved = false;
    try {
      const [providers, connections] = await Promise.all([this.api.providers(), id ? this.api.connections() : Promise.resolve([])]);
      this.providers.set(providers);
      if (id) {
        const found = connections.find((c) => c.id === id);
        if (!found) {
          this.missing.set(true);
          return;
        }
        this.editing.set(found);
        this.name = found.name;
        this.values = { ...found.settings };
        this.providerName.set(found.provider);
      } else {
        this.editing.set(null);
        this.name = '';
        this.values = {};
        // Relayo's own sending comes first when the platform offers it.
        this.providerName.set(providers[0]?.name ?? '');
      }
      this.snapshot = this.fingerprint();
      this.loaded.set(true);
    } catch (error) {
      this.toasts.error(error);
      this.missing.set(true);
    }
  }

  protected pick(name: string): void {
    this.providerName.set(name);
    this.values = {};
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const values = Object.fromEntries(Object.entries(this.values).filter(([, v]) => v?.trim()));
      const current = this.editing();
      const saved = current
        ? await this.api.updateConnection(current.id, { name: this.name.trim(), values })
        : await this.api.createConnection({ name: this.name.trim(), provider: this.providerName(), values });
      this.saved = true;
      this.toasts.show(current ? 'Conexión guardada' : 'Conexión añadida');
      await this.router.navigate(['/connections', saved.id]);
    } catch (error) {
      this.toasts.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
