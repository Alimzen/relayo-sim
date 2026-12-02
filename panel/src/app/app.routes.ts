import { inject } from '@angular/core';
import { Router, type CanActivateFn, type CanDeactivateFn, type Routes } from '@angular/router';
import { Session } from './core/session';

const signedIn: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  const ok = await inject(Session).ensure();
  return ok || router.createUrlTree(['/login'], { queryParams: { next: state.url } });
};

const signedOut: CanActivateFn = async () => {
  const router = inject(Router);
  const ok = await inject(Session).ensure();
  return !ok || router.createUrlTree(['/overview']);
};

const page = (title: string) => `${title} · Relayo Sim`;

/** An editor page decides whether it can be left: with unsaved edits it asks first (it has `canLeave()`). */
const keepEdits: CanDeactivateFn<{ canLeave?: () => boolean }> = (editor) => editor.canLeave?.() ?? true;

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [signedOut],
    loadComponent: () => import('./pages/auth/login').then((m) => m.LoginPage),
    title: page('Entrar'),
  },
  {
    path: 'signup',
    canActivate: [signedOut],
    loadComponent: () => import('./pages/auth/signup').then((m) => m.SignupPage),
    title: page('Crear cuenta'),
  },
  {
    path: 'forgot-password',
    canActivate: [signedOut],
    loadComponent: () => import('./pages/auth/forgot-password').then((m) => m.ForgotPasswordPage),
    title: page('Recuperar contraseña'),
  },
  {
    path: 'reset-password',
    loadComponent: () => import('./pages/auth/reset-password').then((m) => m.ResetPasswordPage),
    title: page('Nueva contraseña'),
  },
  {
    path: 'invite',
    loadComponent: () => import('./pages/auth/invite').then((m) => m.InvitePage),
    title: page('Invitación'),
  },
  {
    path: 'verify-email',
    loadComponent: () => import('./pages/auth/verify-email').then((m) => m.VerifyEmailPage),
    title: page('Confirmar email'),
  },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: 'overview', loadComponent: () => import('./pages/overview').then((m) => m.OverviewPage), title: page('Resumen') },
      { path: 'messages', loadComponent: () => import('./pages/messages').then((m) => m.MessagesPage), title: page('Mensajes') },
      {
        path: 'messages/:id',
        loadComponent: () => import('./pages/message-detail').then((m) => m.MessageDetailPage),
        title: page('Mensaje'),
      },
      {
        path: 'deliverability',
        loadComponent: () => import('./pages/deliverability').then((m) => m.DeliverabilityPage),
        title: page('Entregabilidad'),
      },
      { path: 'inbox', loadComponent: () => import('./pages/inbox').then((m) => m.InboxPage), title: page('Recibidos') },
      {
        path: 'inbox/:id',
        loadComponent: () => import('./pages/inbox-detail').then((m) => m.InboxDetailPage),
        title: page('Correo recibido'),
      },
      { path: 'send', loadComponent: () => import('./pages/compose').then((m) => m.ComposePage), title: page('Enviar') },
      { path: 'scheduled', loadComponent: () => import('./pages/scheduled').then((m) => m.ScheduledPage), title: page('Programados') },
      {
        path: 'scheduled/:id',
        loadComponent: () => import('./pages/scheduled-detail').then((m) => m.ScheduledDetailPage),
        title: page('Envío programado'),
      },
      { path: 'templates', loadComponent: () => import('./pages/templates').then((m) => m.TemplatesPage), title: page('Plantillas') },
      // "new" goes before ":ref", or it would be read as the alias of a template.
      {
        path: 'templates/new',
        loadComponent: () => import('./pages/template-editor').then((m) => m.TemplateEditorPage),
        canDeactivate: [keepEdits],
        title: page('Nueva plantilla'),
      },
      {
        path: 'templates/:ref',
        loadComponent: () => import('./pages/template-detail').then((m) => m.TemplateDetailPage),
        title: page('Plantilla'),
      },
      {
        path: 'templates/:ref/edit',
        loadComponent: () => import('./pages/template-editor').then((m) => m.TemplateEditorPage),
        canDeactivate: [keepEdits],
        title: page('Editar plantilla'),
      },
      { path: 'scenarios', loadComponent: () => import('./pages/scenarios').then((m) => m.ScenariosPage), title: page('Escenarios') },
      { path: 'keys', loadComponent: () => import('./pages/keys').then((m) => m.KeysPage), title: page('Claves de API') },
      {
        path: 'keys/new',
        loadComponent: () => import('./pages/key-create').then((m) => m.KeyCreatePage),
        title: page('Nueva clave'),
      },
      {
        path: 'keys/:id',
        loadComponent: () => import('./pages/key-detail').then((m) => m.KeyDetailPage),
        title: page('Clave'),
      },
      { path: 'connections', loadComponent: () => import('./pages/connections').then((m) => m.ConnectionsPage), title: page('Conexiones') },
      {
        path: 'connections/new',
        loadComponent: () => import('./pages/connection-form').then((m) => m.ConnectionFormPage),
        canDeactivate: [keepEdits],
        title: page('Añadir conexión'),
      },
      {
        path: 'connections/:id',
        loadComponent: () => import('./pages/connection-detail').then((m) => m.ConnectionDetailPage),
        title: page('Conexión'),
      },
      {
        path: 'connections/:id/edit',
        loadComponent: () => import('./pages/connection-form').then((m) => m.ConnectionFormPage),
        canDeactivate: [keepEdits],
        title: page('Editar conexión'),
      },
      { path: 'domains', loadComponent: () => import('./pages/domains').then((m) => m.DomainsPage), title: page('Dominios') },
      {
        path: 'domains/new',
        loadComponent: () => import('./pages/domain-add').then((m) => m.DomainAddPage),
        title: page('Añadir dominio'),
      },
      {
        path: 'domains/:id',
        loadComponent: () => import('./pages/domain-detail').then((m) => m.DomainDetailPage),
        title: page('Dominio'),
      },
      { path: 'suppressions', loadComponent: () => import('./pages/suppressions').then((m) => m.SuppressionsPage), title: page('Supresiones') },
      { path: 'webhooks', loadComponent: () => import('./pages/webhooks').then((m) => m.WebhooksPage), title: page('Webhooks') },
      // "new" goes before ":id", or it would be read as the id of an endpoint.
      {
        path: 'webhooks/endpoints/new',
        loadComponent: () => import('./pages/webhook-endpoint-form').then((m) => m.WebhookEndpointFormPage),
        canDeactivate: [keepEdits],
        title: page('Añadir endpoint'),
      },
      {
        path: 'webhooks/endpoints/:id',
        loadComponent: () => import('./pages/webhook-endpoint-detail').then((m) => m.WebhookEndpointDetailPage),
        title: page('Endpoint'),
      },
      {
        path: 'webhooks/endpoints/:id/edit',
        loadComponent: () => import('./pages/webhook-endpoint-form').then((m) => m.WebhookEndpointFormPage),
        canDeactivate: [keepEdits],
        title: page('Editar endpoint'),
      },
      {
        path: 'webhooks/deliveries/:id',
        loadComponent: () => import('./pages/webhook-delivery-detail').then((m) => m.WebhookDeliveryDetailPage),
        title: page('Entrega del webhook'),
      },
      { path: 'settings', loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage), title: page('Ajustes') },
      { path: 'activity', loadComponent: () => import('./pages/activity').then((m) => m.ActivityPage), title: page('Actividad') },
      { path: 'team', loadComponent: () => import('./pages/team').then((m) => m.TeamPage), title: page('Equipo') },
      { path: 'account', loadComponent: () => import('./pages/account').then((m) => m.AccountPage), title: page('Cuenta') },
      { path: 'admin', loadComponent: () => import('./pages/admin').then((m) => m.AdminPage), title: page('Administración') },
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
    ],
  },
  { path: '**', redirectTo: 'overview' },
];
