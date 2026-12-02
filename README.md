# Relayo Sim

Plataforma open source para probar y enviar correo y SMS:

- **Simulador** (modo de prueba): la app envía —por SMTP o por la API HTTP— y responde como el mundo real: rebotes,
  greylisting, bloqueos, buzón lleno, quejas, retrasos… con los eventos como webhooks firmados con el formato de Relayo.
- **Proveedor** (modo en vivo): entrega de verdad por las cuentas de proveedor de cada proyecto (SES, SendGrid, Resend,
  Postmark, Mailgun, SMTP, Twilio) con failover, supresiones, enlaces de baja, seguimiento de aperturas y clics,
  recepción de respuestas y entregabilidad por dominio, plantilla y etiqueta.
- **Panel** para equipos: proyectos, claves con permisos, plantillas, webhooks con varios endpoints, registro de
  actividad y auditoría, verificación en dos pasos.

Se puede usar alojado en [relayo.alimzen.com](https://relayo.alimzen.com) o instalar en un servidor propio (ver
[Despliegue](#despliegue)). La librería y los drivers (`@alimzen/relayo`, `@alimzen/relayo-cloud`,
`@alimzen/relayo-simulator`…) están en [Alimzen/relayo](https://github.com/Alimzen/relayo).

Licencia: [GNU AGPL-3.0](LICENSE). Puedes usarla, modificarla y alojarla; si ofreces a otros una versión modificada
como servicio, tienes que publicar tus cambios con la misma licencia. Para contribuir, [CONTRIBUTING.md](CONTRIBUTING.md);
para avisar de un fallo de seguridad, [SECURITY.md](SECURITY.md).

## Arquitectura

```
App ──SMTP :2525──▶ SmtpSimServer ─┐
App ──HTTP /v1────▶ API (NestJS) ──┼─▶ SimulationService ──▶ escenario (catálogo)
                                   │        │
                                   │        ├─▶ SimStore (PostgreSQL | memoria)
                                   │        └─▶ EventScheduler (BullMQ | timers) ─▶ evento ─▶ WebhookDispatcher (BullMQ | timers) ─▶ webhook firmado
```

- `src/scenarios/`: catálogo de escenarios y selección (dirección mágica o cabecera `X-Sim-Scenario`). Cada
  escenario define la respuesta SMTP en vivo y la línea de tiempo de eventos; los rebotes se clasifican con
  `classifyBounce` de `@alimzen/relayo`, así el simulador coincide con lo que reportan los drivers.
- `src/smtp/`: servidor SMTP (`smtp-server`). Autenticación con la API key del proyecto. Responde en
  `RCPT TO` (dirección) o tras `DATA` (contenido, cabecera de escenario). `timeout` deja la conexión colgada
  hasta `SMTP_MAX_HANG_MS`.
- `src/simulation/`: `SimulationService`, que une escenarios, almacenamiento, planificación y webhooks.
- `src/store/`, `src/scheduler/`, `src/webhooks/`, `src/queues/`: interfaces con implementación en memoria
  (tests, local) y de producción (PostgreSQL, BullMQ).
- `src/api/`: API HTTP.

## Cuentas

Usuarios con correo y contraseña (scrypt), sesión en una cookie `relayo_session` (HttpOnly, SameSite=Lax, 30 días;
el servidor guarda solo su SHA-256). Cada usuario tiene proyectos y cada proyecto sus claves de API (se muestran una
sola vez y se pueden revocar). Al registrarse se crea «Mi primer proyecto».

- Con sesión, el proyecto se elige con la cabecera `X-Relayo-Project`, y toda petición que cambie algo debe llevar
  `X-Relayo-Client` (protección CSRF). Las claves y el secreto del webhook solo se gestionan con sesión.
- Login limitado a 10 fallos por correo y 50 por IP cada 15 minutos.
- Los proyectos creados antes de las cuentas (o con `ADMIN_TOKEN`) no tienen dueño: se vinculan a una cuenta con
  `POST /v1/projects/claim` y una de sus claves («Vincular proyecto existente» en el panel).

## API

Referencia completa e interactiva en `/docs` (OpenAPI 3.1 en `/openapi.json`, escrita en `src/api/openapi.ts`). `test/openapi.test.ts` falla si una ruta nueva no está documentada ni en la lista de excluidas (las del panel).

«API key» = `Authorization: Bearer <clave>`, o sesión del panel con `X-Relayo-Project`.

Los envíos (`POST /v1/messages`, `POST /v1/sms`) aceptan `Idempotency-Key`: repetir la petición con la misma clave en 24 h devuelve la primera respuesta (con `Idempotent-Replayed: true`) sin enviar otra vez; la misma clave con otro cuerpo da 422, y mientras la primera sigue en curso, 409. Los drivers `@alimzen/relayo-simulator` y `@alimzen/relayo-cloud` la mandan solos con el id del mensaje.

| Método y ruta | Auth | |
| --- | --- | --- |
| `GET /health` | — | 200 si PostgreSQL y Redis responden, 503 si no (`checks` dice cuál); para monitores de disponibilidad |
| `GET /health/live` | — | El proceso responde: para el health check del contenedor |
| `GET /v1/status` · `/status` | — | Estado público: cada componente ahora y su disponibilidad en 90 días (comprobada cada minuto), con las incidencias que publican los administradores en Administración |
| `GET /v1/auth/config` | — | `{ signup, minPassword }` |
| `POST /v1/auth/signup`, `/login`, `/logout` | — | Abre o cierra la sesión |
| `GET`, `PATCH /v1/auth/me` · `POST /v1/auth/password` | Sesión | Perfil y contraseña (cierra las otras sesiones) |
| `POST /v1/auth/verify` · `/verify/resend` | — · Sesión | Confirma el email con el token del enlace, o reenvía el enlace |
| `POST /v1/project/managed-access` | Sesión | Solicita el envío de Relayo para el proyecto |
| `GET /v1/admin/managed` · `POST /v1/admin/managed/:projectId` | Admin | Solicitudes del envío de Relayo; `{ decision: 'approved' \| 'denied' }` |
| `GET`, `POST /v1/projects` · `POST /v1/projects/claim` | Sesión | Proyectos del usuario |
| `GET /v1/project/team` · `POST /invites` · `DELETE /invites/:id` · `PATCH`, `DELETE /members/:userId` | Sesión | Equipo del proyecto: invitar por email (admin o member), cambiar roles, quitar; `DELETE /members/me` para salir. Los miembros ven y envían, pero no tocan claves, conexiones, dominios ni ajustes |
| `GET /v1/invites/:token` · `POST /v1/invites/accept` | — · Sesión | Invitación (7 días): qué es, y aceptarla con la cuenta de ese email |
| `GET /v1/scenarios` | — | Catálogo |
| `POST /v1/messages` | API key | Envío de email (202, `{ id, status: 'queued' }`) |
| `GET`, `POST /v1/project/templates` · `GET`, `PATCH`, `DELETE /:ref` · `POST /:ref/preview` | API key | Plantillas (por id o alias). Los envíos aceptan `{ template, variables }`: `{{nombre}}`, `{{cliente.nombre}}`, `{{{html}}}` sin escapar, `{{#if}}…{{else}}…{{/if}}`, `{{#unless}}` y `{{#each lista}}`; si falta una variable, 422 |
| `GET /v1/scheduled?status=` · `GET`, `DELETE /v1/scheduled/:id` | API key | Envíos con `sendAt` (ISO, hasta 30 días): se validan al llegar, salen a su hora (cada 15 s se revisan) y se pueden cancelar mientras están pendientes |
| `GET /v1/project/webhook/deliveries` · `/deliveries/:id` · `/stats` | API key | Registro de entregas del webhook (`status=failed`, `before`): respuesta, error, intento, y el evento enviado |
| `POST /v1/project/webhook/deliveries/:id/redeliver` · `/webhook/test` | API key | Reenvía un evento ahora, o envía uno de prueba (cabecera `Relayo-Test: true`) |
| `POST /v1/sms` | API key | Envío de SMS o WhatsApp: `{ from?, to, body, metadata?, relayoMessageId?, scenario?, whatsapp? }` (202). WhatsApp con destinatarios `whatsapp:+…` (sin mezclar con SMS), desde el remitente de WhatsApp de la conexión de Twilio; `whatsapp: { contentSid, contentVariables }` para plantillas aprobadas |
| `GET /v1/messages?limit=&before=&q=&status=` | API key | Últimos mensajes, con búsqueda y filtro por tipo de evento |
| `GET /v1/messages/:id` | API key | Mensaje con su línea de tiempo |
| `GET /v1/messages/:id/content` | API key | Correo capturado: cuerpos, cabeceras y adjuntos (imágenes `cid:` incrustadas) |
| `GET /v1/messages/:id/raw` · `/attachments/:index` | API key | Original (`.eml`) y adjuntos, como descarga |
| `GET /v1/messages/:id/events/:eventId/report` | API key | DSN o ARF del evento (`message/rfc822`) |
| `GET`, `PATCH /v1/project` | API key | Proyecto, `name`, `webhookUrl` y `reportsSmtpUrl` |
| `GET /v1/project/stats?days=` | API key | Totales y serie diaria (1–90 días) |
| `GET`, `POST /v1/project/keys` · `DELETE /v1/project/keys/:id` | Sesión | Claves de API |
| `GET /v1/project/webhook-secret` · `POST …/rotate` | Sesión | Secreto de firma |
| `POST /v1/admin/projects` | `ADMIN_TOKEN` | Crea un proyecto sin dueño (scripts); devuelve `apiKey` y `webhookSecret` una sola vez |

Webhooks: `POST` con un evento Relayo en JSON y `Relayo-Signature: t=<unix>,v1=<hex HMAC-SHA256 de "t.cuerpo">`
(secreto del proyecto). 8 reintentos con backoff exponencial.

## SMS

`POST /v1/sms` acepta SMS como la API de un proveedor (`to` en E.164, `body` de hasta 1600 caracteres, `from` un número
o un remitente alfanumérico de hasta 11). Cada número sigue su escenario y los eventos llegan por el mismo webhook
firmado que el email, con `channel: "sms"`. Los números son ficticios (555-01XX): ningún teléfono real los recibe.

| Número | Escenario | Eventos |
| --- | --- | --- |
| `+12015550100` (o cualquier otro) | `delivered` | accepted → delivered |
| `+12015550101` | `invalid-number` | bounced hard / `user_unknown` (error 30005) |
| `+12015550102` | `landline` | bounced hard: un fijo no recibe SMS (30006) |
| `+12015550103` | `unreachable` | deferred ×2 → bounced soft / `temporary_failure` (30003) |
| `+12015550104` | `carrier-filtered` | bounced block / `content_rejected`: filtrado como spam (30007) |
| `+12015550105` | `opt-out` | delivered → unsubscribed (responde STOP) |
| `+12015550106` | `suppressed` | rejected / `suppressed`: ya había respondido STOP |
| `+12015550107` | `delay` | deferred → delivered a los 30 s |

El campo `scenario` elige el escenario para todos los destinatarios. En la librería, `simulatorSms()` y
`scenarioNumber()` de `@alimzen/relayo-simulator`. El panel muestra los SMS junto a los correos (filtro por canal) y
tiene su pestaña en Escenarios para enviar pruebas.

## Modo en vivo

Relayo también es un proveedor: el mismo proyecto tiene claves de prueba (`rly_test_…`, simulan) y en vivo
(`rly_live_…`, entregan de verdad), por la API, por SMTP y con `@alimzen/relayo-cloud`. El panel cambia entre los
dos modos con el selector de la barra (cabecera `X-Relayo-Mode`); cada clave lleva el suyo.

- **Conexiones**: las cuentas de proveedor del proyecto. Email: SES, SendGrid, Resend, Postmark, Mailgun o SMTP;
  SMS: Twilio. Cada canal entrega por la primera conexión y, si falla, prueba la siguiente (orden editable). Las
  credenciales se guardan cifradas (AES-256-GCM con `SECRETS_KEY`).
- **Eventos**: cada conexión tiene su URL de eventos (`/v1/inbound/<token>`) para configurarla en el proveedor. Los
  eventos se normalizan, llevan el `messageId` y la `metadata` del envío y llegan al webhook del proyecto como los
  simulados. Con Twilio, Relayo pone esa URL como `StatusCallback` en cada SMS (por eso necesita `PUBLIC_URL`);
  para recibir las bajas (STOP), configúrala también como webhook de mensajes entrantes del número.
- **Supresiones**: los rebotes duros, las quejas y las bajas añaden la dirección o el número a la lista del
  proyecto, y los envíos siguientes a ella se rechazan (`rejected` / `suppressed`) sin llegar al proveedor.
- **Envío de Relayo** (opcional, `MANAGED_SMTP_URL`): Relayo entrega por su propio relay, firmando con DKIM el
  dominio del remitente, que se verifica en Dominios (registros DKIM y SPF). Cada proyecto lo solicita y un
  administrador (`ADMIN_EMAILS`) lo aprueba en Administración; al dueño le llega la respuesta por correo
  (`MANAGED_APPROVAL=auto` aprueba sin revisión). Límite diario por proyecto, y pausa si los rebotes duros pasan
  del 5 % o las quejas del 0,3 %.
- **Email confirmado**: con `MAIL_URL`, las cuentas nuevas confirman su email (enlace de 24 h) antes de crear
  claves en vivo, conexiones o pedir el envío de Relayo. Sin `MAIL_URL` nacen confirmadas.
- **Límites**: los envíos reales tienen su propio límite mensual (`LIVE_MONTHLY_MESSAGE_LIMIT`), aparte del de
  mensajes simulados; el ritmo por minuto cuenta ambos.
- **Conexiones que fallan**: tras tres errores transitorios seguidos (proveedor caído, tiempo agotado, límite), una
  conexión pasa al final durante un minuto; el panel la muestra «En pausa».
- **Enviar**: el panel tiene una página para escribir un correo o un SMS a mano, en el modo que esté activo.

## Bandeja de captura

El simulador guarda cada correo completo (el MIME tal cual llega por SMTP; por la API, el que habría enviado un
proveedor, con `html`, `text`, `replyTo`, `headers` y `attachments: [{ filename, content (base64), contentType?, cid? }]`).
El panel lo muestra en pestañas: vista previa (escritorio o móvil), texto, HTML y cabeceras, con los adjuntos y la
descarga del original. La vista previa corre en un iframe sin scripts y con origen opaco, y los adjuntos se sirven
siempre como descarga: el contenido capturado no se ejecuta nunca en el origen del simulador.

## Informes por correo (DSN y ARF)

Como un servidor de correo real, el simulador avisa por correo al remitente del sobre (`MAIL FROM`, o `from` en
la API): un **DSN** (RFC 3464, `multipart/report`) por cada rebote (`Action: failed`) o aplazamiento
(`Action: delayed`), y un **informe ARF** (RFC 5965) por cada queja. Se envían con remitente nulo (`MAIL FROM:<>`)
a través del servidor SMTP que el proyecto configure en `reportsSmtpUrl` (`PATCH /v1/project`; `null` o `""` lo
quita; la API lo devuelve sin contraseña). Citan las cabeceras originales (`Message-ID`, `X-Relayo-Message-ID`,
`X-Relayo-Metadata`), así que `@alimzen/relayo-bounces` / `@alimzen/relayo-imap` los convierten en el evento con el
`messageId` y la `metadata` del envío: está probado así, de punta a punta.

- Por SMTP, los escenarios de rechazo responden al momento. Con `+async` (`hard-bounce+async@`, `blocked+async@`…)
  el simulador **acepta** y rebota después, como un relay: así se prueba la lectura del buzón de rebotes.
- `GET /v1/messages/:id/events/:eventId/report` devuelve el informe de un evento (`message/rfc822`), sin necesidad
  de servidor SMTP. El panel lo muestra con «Ver DSN» / «Ver ARF».

## Panel

Angular 21 (`panel/`), en español: registro y entrada, selector de proyectos, resumen con indicadores y gráfico de
eventos por día, mensajes con búsqueda y filtro por estado, línea de tiempo por destinatario con códigos SMTP y
DSN/ARF, escenarios con envío de prueba, claves de API, webhooks (URL, secreto, informes por correo), ajustes y
cuenta. Claro y oscuro, adaptado a móvil.

```sh
cd panel && pnpm install
pnpm start          # http://localhost:4200, con proxy de /v1 a :3000
pnpm build          # el servidor sirve panel/dist (PANEL_DIR para otra ruta)
```

La referencia de la API (`public/docs.html`) se sirve en `/docs`. La plataforma no trae sitio web: `/` abre el panel.
Una instalación puede poner el suyo en `site/` (o `SITE_DIR`): ver [site/README.md](site/README.md).

Angular 22 pide Node ≥ 22.22; se usa la 21 porque el entorno tiene Node 22.17. Subir de versión al actualizar Node.

## Desarrollo

```sh
pnpm install
pnpm test                      # en memoria; con DATABASE_URL en .env también contra PostgreSQL (esquema temporal)
pnpm smoke                     # contra una instancia en marcha (TIME_SCALE=0): crea un proyecto y envía escenarios por SMTP
docker compose up -d           # PostgreSQL (5433) y Redis (6379)
ADMIN_TOKEN=dev DATABASE_URL=postgres://relayo:relayo@localhost:5433/relayo_sim REDIS_URL=redis://localhost:6379 pnpm dev
```

| Variable | Por defecto | |
| --- | --- | --- |
| `PORT` / `SMTP_PORT` | 3000 / 2525 | `SMTP_PORT=off` desactiva SMTP |
| `DATABASE_URL` | — | Sin ella, memoria |
| `REDIS_URL` | — | Sin ella, timers en proceso |
| `ADMIN_TOKEN` | — | Para `/v1/admin/projects` (scripts y smoke) |
| `SIGNUP` | abierto | `closed` cierra el registro |
| `COOKIE_SECURE` | — | Cookie `Secure`; activa siempre con `NODE_ENV=production` |
| `TRUST_PROXY` | — | Detrás de un proxy, para leer la IP real (límite de login) |
| `TIME_SCALE` | 1 | Multiplica los retrasos; `0` = todo al instante |
| `SMTP_MAX_HANG_MS` | 120000 | Límite del escenario `timeout` |
| `TLS_KEY` / `TLS_CERT` | — | PEM para STARTTLS |
| `TLS_KEY_FILE` / `TLS_CERT_FILE` | — | Rutas a los PEM; se releen dos veces al día (certificados que se renuevan) |
| `RETENTION_DAYS` | 7 | Días que se guardan los mensajes y su contenido; se purgan cada hora. `0` = siempre |
| `MONTHLY_MESSAGE_LIMIT` / `MESSAGES_PER_MINUTE` | 0 / 0 | Límites por proyecto (`0` = sin límite). Al pasarlos: HTTP 429; SMTP 452 (mes) o 421 (ritmo) |
| `LIVE_MONTHLY_MESSAGE_LIMIT` | 0 | Envíos reales por proyecto y mes, contados aparte de los simulados (`0` = sin límite) |
| `ADMIN_EMAILS` | — | Emails (separados por comas) de quienes revisan el envío de Relayo en el panel; deben estar confirmados |
| `UPDATE_CHECK` / `UPDATE_REPO` | `true` / `Alimzen/relayo-sim` | Cada pocas horas la instancia pregunta a GitHub cuál es la última release, y el panel avisa a los administradores si es más nueva que la instalada. Solo sale la versión en uso. `false` lo desactiva; `UPDATE_REPO` (`dueño/nombre`) sigue las releases de tu fork |
| `PUBLIC_URL` | `http://localhost:PORT` | Dirección pública: enlaces de los correos (recuperar contraseña, bajas, seguimiento) y URLs de entrada |
| `TERMS_URL` / `PRIVACY_URL` | — | Términos y política de privacidad, enlazados en el registro. Sin ellos, el registro no muestra enlaces |
| `SITE_DIR` | `./site` | Sitio web propio servido en `/` (ver `site/README.md`) |
| `MAIL_URL` / `MAIL_FROM` | — | SMTP para los correos de la plataforma (confirmar email, recuperar contraseña, respuestas a solicitudes). Sin él, los enlaces salen en el log y no se pide confirmar el email |
| `SECRETS_KEY` | — | Clave para cifrar las credenciales de las conexiones y firmar los enlaces de baja y de seguimiento. Obligatoria en producción (sin ella no hay modo en vivo); en desarrollo, una clave fija |
| `SECRETS_KEY_PREVIOUS` | — | Para cambiar `SECRETS_KEY`: la clave anterior (o varias, separadas por comas). Al arrancar se vuelve a cifrar todo con la nueva y el log dice cuándo se puede quitar |
| `MANAGED_SMTP_URL` | — | Relay del envío de Relayo (p. ej. SMTP de Amazon SES). Sin él, la opción no aparece |
| `MANAGED_SPF_INCLUDE` / `MANAGED_DAILY_LIMIT` | — / 200 | `include:` del SPF que se pide publicar, y envíos al día por proyecto |
| `MANAGED_EVENTS_TOKEN` | — | Token de `/v1/inbound/managed/<token>`, donde SNS publica los eventos del relay |
| `MANAGED_SES_REGION` | — | Si el relay es Amazon SES: cada dominio se registra en SES con la misma clave DKIM (BYODKIM), sin registros extra. Credenciales con `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (permisos `ses:CreateEmailIdentity` y `ses:GetEmailIdentity`) |
| `MANAGED_APPROVAL` | `manual` | `auto` deja usar el envío de Relayo a todos los proyectos sin revisión |

## Despliegue

Una imagen (`Dockerfile`) con API, SMTP y panel. `deploy/` trae lo necesario para un servidor propio
(cualquier VPS con Docker):

- **Caddy** delante: HTTPS con Let's Encrypt, obtenido y renovado solo.
- **SMTP en 587 y 2525** (los puertos de envío que los proveedores de CI dejan abiertos; el 25 no hace falta), con
  STARTTLS usando el mismo certificado. El servicio `certs` lo copia con permisos legibles para el simulador, que
  corre sin privilegios.
- **PostgreSQL y Redis** con volúmenes persistentes.
- **Copia diaria** de la base de datos (03:00 UTC) en `deploy/backups/`, con las 14 últimas.

Con un dominio propio (en el ejemplo, `relayo.example.com`):

1. **DNS**: registro `A` del dominio a la IP del servidor (y `AAAA` si tiene IPv6).
2. **Cortafuegos**: abrir 80 y 443 (web y certificado) y 587 y 2525 (SMTP del simulador).
3. **Correo de la plataforma** (confirmar cuentas, recuperar contraseña, avisos): credenciales SMTP de un proveedor
   (SES, Resend, Postmark, Brevo…) con el dominio del remitente verificado (SPF y DKIM).
4. En el servidor (Docker y el plugin compose instalados):

```sh
git clone https://github.com/Alimzen/relayo-sim.git && cd relayo-sim/deploy
cp .env.example .env            # rellenar: SIM_DOMAIN, POSTGRES_PASSWORD, SECRETS_KEY, MAIL_URL, MAIL_FROM
docker compose up -d --build
docker compose logs -f sim      # la primera vez reinicia hasta que Caddy tiene el certificado (1–2 min)
```

5. Comprobar: `https://relayo.example.com` (el panel), crear cuenta, "¿La olvidaste?" (debe llegar el correo), y un
   envío por SMTP con STARTTLS a `relayo.example.com:587`. Para administrar la plataforma (planes, revisión del envío
   propio), pon tu email en `ADMIN_EMAILS`.

### Con Dokploy (CI/CD)

Así se despliega relayo.alimzen.com; sirve de ejemplo para otra instalación. `.github/workflows/ci-cd.yml`: en cada
push y pull request ejecuta los tests (servidor contra PostgreSQL y Redis reales, y panel). En `main` de
`Alimzen/relayo-sim` (nunca en un fork), si pasan, copia el sitio web de su repositorio privado en `site/` (secreto
`SITE_REPO_TOKEN`), construye la imagen, la sube a `ghcr.io/alimzen/relayo-sim` (`latest` y `sha-<commit>`), avisa a
Dokploy (secreto `DOKPLOY_DEPLOY_URL`) y espera a que `/health` devuelva el commit nuevo.

En Dokploy la aplicación usa la imagen `ghcr.io/alimzen/relayo-sim:latest` (con credenciales del registro si el
paquete es privado), Traefik pone el HTTPS y hay que configurar:

- Variables: `DATABASE_URL`, `REDIS_URL`, `PUBLIC_URL`, `TRUST_PROXY=1`, `ADMIN_TOKEN`, `MONTHLY_MESSAGE_LIMIT`,
  `MESSAGES_PER_MINUTE`, `LIVE_MONTHLY_MESSAGE_LIMIT`, `RETENTION_DAYS`, `MAIL_URL`, `MAIL_FROM`, `SECRETS_KEY`,
  `ADMIN_EMAILS`, `TERMS_URL`, `PRIVACY_URL` y, para el envío propio, `MANAGED_*` (ver `deploy/.env.example`).
- Un monitor de disponibilidad (UptimeRobot, Better Stack…) sobre `/health`: avisa si cae la web, PostgreSQL o Redis.
- El dominio al puerto 3000 del contenedor.
- Puertos publicados 587 y 2525 → 2525 del contenedor (SMTP). Sin `TLS_KEY_FILE`/`TLS_CERT_FILE` el SMTP no ofrece
  STARTTLS (los certificados de Traefik no son accesibles desde el contenedor).
- PostgreSQL y Redis como servicios de Dokploy, con sus copias de seguridad. En `DATABASE_URL` y `REDIS_URL` va la
  **Internal Connection URL** de cada servicio (host = nombre del servicio, puertos 5432 y 6379), no la IP pública con
  el puerto externo: desde el contenedor esa ruta suele estar cortada y la conexión caduca.

### Versiones y avisos de actualización

La versión es la de `package.json` (semver) y `/health` la devuelve junto al commit. Cada release es un tag `vX.Y.Z` con
sus notas en [GitHub](https://github.com/Alimzen/relayo-sim/releases). Mientras `UPDATE_CHECK` no sea `false`, la
instancia consulta la última release (al arrancar y cada 6 horas), y quien está en `ADMIN_EMAILS` ve en el
panel «Hay una versión nueva de Relayo Sim», con un enlace a las novedades; se puede ocultar y vuelve a salir con la
siguiente. También queda una línea en el log al detectarla, y `GET /v1/admin/version` devuelve el estado. Las
pre-releases (`v1.4.0-rc.1`) y los borradores no se ofrecen. Si GitHub no responde, no pasa nada: se conserva lo último
que se supo.

Para publicar una versión (mantenedores): subir `version` en `package.json` con una PR y, una vez fusionada, etiquetar
la fusión con `git tag v1.4.0 && git push origin v1.4.0`. `.github/workflows/release.yml` comprueba que el tag coincide
con `package.json` y que está en `main`, y crea la release con sus notas.

Para actualizar: `git pull && docker compose up -d --build`. Las migraciones de PostgreSQL se aplican solas al
arrancar. Restaurar una copia: `gunzip -c backups/<fichero>.sql.gz | docker compose exec -T postgres psql -U relayo relayo_sim`.
Las copias están en el mismo servidor: sácalas también fuera (otro servidor, S3…).

Las direcciones de escenario (`@sim.relayo.dev`) no necesitan DNS: los correos llegan al SMTP del simulador porque
la aplicación lo usa como servidor de salida, no por MX.

## Licencia

[GNU AGPL-3.0](LICENSE) © Alimzen y quienes contribuyen. La librería y los drivers de
[Alimzen/relayo](https://github.com/Alimzen/relayo) son MIT.
