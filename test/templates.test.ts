import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { Project } from '../src/domain.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { fill, TemplatesService, variablesOf } from '../src/templates/templates.js';

const project: Project = { id: 'prj_1', name: 'P', webhookSecret: 'w', createdAt: new Date() };

describe('template engine', () => {
  it('fills variables, nested ones too, escaping them in HTML unless written with three braces', () => {
    const vars = { name: 'Ana <script>', order: { id: 1042, total: '35,09 €' }, banner: '<b>Hoy</b>' };
    expect(fill('Hola {{name}}, pedido {{ order.id }}', vars)).toBe('Hola Ana <script>, pedido 1042');
    expect(fill('<p>{{name}}</p>{{{banner}}}', vars, true)).toBe('<p>Ana &lt;script&gt;</p><b>Hoy</b>');
    const missing = new Set<string>();
    expect(fill('{{name}} {{order.date}} {{nope}}', vars, false, missing)).toBe('Ana <script>  ');
    expect([...missing]).toEqual(['order.date', 'nope']);
    expect(variablesOf('Hola {{name}}', '<p>{{name}} {{{banner}}} {{ order.id }}</p>')).toEqual(['name', 'banner', 'order.id']);
  });

  it('does not reach into prototypes', () => {
    const missing = new Set<string>();
    expect(fill('{{constructor}}{{toString}}', {}, false, missing)).toBe('');
    expect([...missing]).toEqual(['constructor', 'toString']);
  });
});

describe('template blocks', () => {
  const vars = {
    name: 'Ana',
    plan: 'pro',
    credits: 3,
    vip: true,
    items: [
      { sku: 'A-1', price: 10 },
      { sku: 'B-2', price: 25.5 },
    ],
    tags: ['x', 'y', 'z'],
    prices: { eur: 1, usd: 2 },
  };

  it('shows or hides parts with #if, else if, else and #unless', () => {
    expect(fill('{{#if vip}}VIP{{/if}}', vars)).toBe('VIP');
    expect(fill('{{#if nope}}VIP{{else}}normal{{/if}}', vars)).toBe('normal');
    expect(fill("{{#if plan == 'free'}}F{{else if plan == 'pro'}}P{{else}}?{{/if}}", vars)).toBe('P');
    expect(fill('{{#unless vip}}no{{else}}sí{{/unless}}', vars)).toBe('sí');
    // Empty things are false.
    expect(fill('{{#if zero}}a{{else}}b{{/if}}{{#if empty}}a{{else}}b{{/if}}{{#if none}}a{{else}}b{{/if}}', { zero: 0, empty: [], none: '' })).toBe('bbb');
  });

  it('compares, and joins conditions with and / or / not', () => {
    expect(fill('{{#if credits > 2 and plan == "pro"}}y{{else}}n{{/if}}', vars)).toBe('y');
    expect(fill('{{#if credits >= 4 or vip}}y{{else}}n{{/if}}', vars)).toBe('y');
    expect(fill('{{#if not vip}}y{{else}}n{{/if}}', vars)).toBe('n');
    expect(fill('{{#if credits != 3}}y{{else}}n{{/if}}', vars)).toBe('n');
    // `and` binds tighter than `or`.
    expect(fill('{{#if vip or nope and nope}}y{{else}}n{{/if}}', vars)).toBe('y');
    // A number and its text are equal; text does not compare as a number.
    expect(fill("{{#if code == 5}}y{{else}}n{{/if}}", { code: '5' })).toBe('y');
    expect(fill('{{#if code > 1}}y{{else}}n{{/if}}', { code: 'abc' })).toBe('n');
    expect(fill('{{#if missing == null}}y{{else}}n{{/if}}', {})).toBe('y');
    expect(fill('{{#if items.length > 1}}y{{else}}n{{/if}}', vars)).toBe('y');
  });

  it('repeats lists with #each: items, fields, position, objects and the empty case', () => {
    expect(fill('{{#each tags}}{{this}}{{#unless @last}},{{/unless}}{{/each}}', vars)).toBe('x,y,z');
    expect(fill('{{#each items}}{{@number}}. {{sku}} {{price}}\n{{/each}}', vars)).toBe('1. A-1 10\n2. B-2 25.5\n');
    expect(fill('{{#each prices}}{{@key}}={{this}};{{/each}}', vars)).toBe('eur=1;usd=2;');
    expect(fill('{{#each items}}{{sku}}{{else}}vacío{{/each}}', { items: [] })).toBe('vacío');
    expect(fill('{{#each items}}{{sku}}{{else}}vacío{{/each}}', {})).toBe('vacío');
    // Outer variables stay reachable inside; the item's own fields win.
    expect(fill('{{#each items}}{{name}}:{{sku}} {{/each}}', vars)).toBe('Ana:A-1 Ana:B-2 ');
    expect(fill('{{#each rows}}{{#each this}}{{this}}{{/each}}|{{/each}}', { rows: [[1, 2], [3]] })).toBe('12|3|');
    expect(fill('{{#each items}}{{#if @first}}[{{sku}}]{{/if}}{{/each}}', vars)).toBe('[A-1]');
  });

  it('escapes values in HTML inside blocks, and keeps three braces raw', () => {
    expect(fill('{{#each l}}<li>{{a}}{{{a}}}</li>{{/each}}', { l: [{ a: '<b>' }] }, true)).toBe('<li>&lt;b&gt;<b></li>');
  });

  it('reports what is missing: output tags only, with the loop named for item fields', () => {
    const missing = new Set<string>();
    expect(fill('{{#if nope}}{{ghost}}{{/if}}{{#if vip}}{{late}}{{/if}}', vars, false, missing)).toBe('');
    expect([...missing]).toEqual(['late']);
    const inLoop = new Set<string>();
    fill('{{#each items}}{{sku}}{{color}}{{/each}}', vars, false, inLoop);
    expect([...inLoop]).toEqual(['items[].color']);
    // A preview built from empty samples counts '' as missing.
    const empty = new Set<string>();
    fill('{{a}}{{#if b}}{{c}}{{/if}}', { a: '', b: true, c: 'x' }, false, empty, { emptyIsMissing: true });
    expect([...empty]).toEqual(['a']);
  });

  it('lists the variables of conditions and lists, but not the fields of items', () => {
    expect(variablesOf('{{#if vip and plan == "pro"}}{{name}}{{/if}}{{#each items}}{{sku}}{{this}}{{@index}}{{/each}}{{#unless late}}{{{html}}}{{/unless}}')).toEqual([
      'vip',
      'plan',
      'name',
      'items',
      'late',
      'html',
    ]);
    // A wrong block still lists its plain variables, so the editor does not go blank while typing.
    expect(variablesOf('{{#if a}}{{b}}')).toEqual(['b']);
  });

  it('takes the line of a block tag that is alone on it, and drops comments', () => {
    const text = 'Hola\n{{#if vip}}\nEres VIP\n{{else}}\nEres normal\n{{/if}}\n{{! nota }}\nFin\n';
    expect(fill(text, { vip: true })).toBe('Hola\nEres VIP\nFin\n');
    expect(fill(text, { vip: false })).toBe('Hola\nEres normal\nFin\n');
    expect(fill('a{{!-- {{x}} --}}b', {})).toBe('ab');
    expect(fill('{{#if vip}}\r\nsí\r\n{{/if}}\r\n', { vip: true })).toBe('sí\r\n');
  });

  it('leaves other braces alone, and unsubscribe_url for the live send', () => {
    expect(fill('{{ not valid! }} {"a": {"b": 1}} {{}}', {})).toBe('{{ not valid! }} {"a": {"b": 1}} {{}}');
    expect(fill('{{#if vip}}<a href="{{unsubscribe_url}}">baja</a>{{/if}}', { vip: true })).toBe('<a href="{{unsubscribe_url}}">baja</a>');
  });

  it('does not reach into prototypes from blocks', () => {
    expect(fill('{{#if constructor}}y{{else}}n{{/if}}{{#each constructor}}x{{/each}}{{#each items.constructor}}x{{/each}}', { items: [] })).toBe('n');
  });

  it('refuses wrong blocks with a message that says what to fix', () => {
    const bad = (text: string) => () => fill(text, {});
    expect(bad('{{#if a}}x')).toThrow('Falta cerrar «{{/if}}»');
    expect(bad('x{{/if}}')).toThrow('no cierra ningún bloque');
    expect(bad('{{#if a}}{{/each}}')).toThrow('no coincide');
    expect(bad('{{else}}')).toThrow('dentro de un bloque');
    expect(bad('{{#if a}}{{else}}{{else}}{{/if}}')).toThrow('después de un «{{else}}»');
    expect(bad('{{#unless a}}{{else if b}}{{/unless}}')).toThrow('no es válido');
    expect(bad('{{#if}}x{{/if}}')).toThrow('necesita una condición');
    expect(bad('{{#if a ==}}x{{/if}}')).toThrow('no es válida');
    expect(bad('{{#if a b}}x{{/if}}')).toThrow('no es válida');
    expect(bad('{{#each}}x{{/each}}')).toThrow('nombre de una lista');
    expect(bad('{{#with a}}x{{/with}}')).toThrow('los bloques son');
    expect(bad('{{#if a}}'.repeat(11))).toThrow('anidarse');
  });

  it('stops runaway templates', () => {
    const big = Array.from({ length: 1000 }, (_, i) => i);
    expect(() => fill('{{#each a}}{{#each a}}{{#each a}}x{{/each}}{{/each}}{{/each}}', { a: big })).toThrow('repite demasiado');
    expect(() => fill(`{{#each a}}{{#each a}}${'y'.repeat(1000)}{{/each}}{{/each}}`, { a: big.slice(0, 100) })).toThrow('demasiado grande');
  });
});

describe('templates', () => {
  it('saves, renders and refuses sends with missing variables', async () => {
    const service = new TemplatesService(new MemoryStore());
    const created = await service.create(project, {
      alias: 'Bienvenida',
      channel: 'email',
      subject: 'Hola {{name}}',
      html: '<p>Tu código es {{code}}</p>',
    });
    expect(created).toMatchObject({ alias: 'bienvenida', name: 'Bienvenida', channel: 'email' });
    await expect(service.create(project, { alias: 'bienvenida', subject: 's', text: 't' })).rejects.toMatchObject({ status: 409 });
    await expect(service.create(project, { alias: 'Con espacios', subject: 's', text: 't' })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(project, { alias: 'vacia', subject: 's' })).rejects.toMatchObject({ status: 400 });

    expect(await service.renderEmail(project, 'bienvenida', { name: 'Ana', code: 482913 })).toEqual({
      subject: 'Hola Ana',
      html: '<p>Tu código es 482913</p>',
    });
    await expect(service.renderEmail(project, 'bienvenida', { name: 'Ana' })).rejects.toThrow('Faltan variables para la plantilla «bienvenida»: code');
    await expect(service.renderSms(project, 'bienvenida')).rejects.toMatchObject({ status: 400 });
    await expect(service.renderEmail(project, 'nope')).rejects.toMatchObject({ status: 404 });
    expect(await service.preview(project, created.id, { name: 'Ana' })).toEqual({ rendered: { subject: 'Hola Ana', html: '<p>Tu código es </p>' }, missing: ['code'] });

    const updated = await service.update(project, 'bienvenida', { text: 'Código: {{code}}', html: '' });
    expect(updated).toMatchObject({ subject: 'Hola {{name}}', text: 'Código: {{code}}' });
    expect(updated.html).toBeUndefined();
  });

  it('renders blocks, and refuses to save a template with a wrong one', async () => {
    const service = new TemplatesService(new MemoryStore());
    await service.create(project, {
      alias: 'factura',
      subject: '{{#if urgent}}URGENTE: {{/if}}Factura {{number}}',
      text: 'Hola {{name}}\n{{#each lines}}- {{item}}: {{price}}\n{{/each}}',
    });
    expect(await service.renderEmail(project, 'factura', { urgent: true, number: 7, name: 'Ana', lines: [{ item: 'A', price: 1 }, { item: 'B', price: 2 }] })).toEqual({
      subject: 'URGENTE: Factura 7',
      text: 'Hola Ana\n- A: 1\n- B: 2\n',
    });
    await expect(service.renderEmail(project, 'factura', { number: 7, name: 'Ana', lines: [{ item: 'A' }] })).rejects.toThrow('lines[].price');
    await expect(service.create(project, { alias: 'rota', subject: 's', html: '{{#if a}}<p>x</p>' })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('«html» tiene un error en sus bloques'),
    });
    await expect(service.update(project, 'factura', { text: '{{/each}}' })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(project, { alias: 'sms', channel: 'sms', body: '{{#each}}' })).rejects.toMatchObject({ status: 400 });
  });

  it('keeps the visual design of an email, until it is dropped', async () => {
    const service = new TemplatesService(new MemoryStore());
    const design = { version: 1, theme: { accent: '#2f5bea' }, blocks: [{ id: 'b1', type: 'heading', text: 'Hola {{nombre}}' }] };
    const created = await service.create(project, { alias: 'visual', subject: 'Hola', html: '<h1>Hola {{nombre}}</h1>', design });
    expect(created.design).toEqual(design);
    // Other changes keep it; null drops it.
    expect((await service.update(project, 'visual', { subject: 'Otro' })).design).toEqual(design);
    expect((await service.update(project, 'visual', { design: null })).design).toBeUndefined();
    await expect(service.create(project, { alias: 'sms', channel: 'sms', body: 'x', design })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(project, { alias: 'mal', subject: 's', text: 't', design: [1] })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(project, { alias: 'grande', subject: 's', text: 't', design: { x: 'a'.repeat(200_001) } })).rejects.toMatchObject({ status: 400 });
  });
});

describe('templates in the API', () => {
  it('sends emails and SMS from templates, with fields in the request winning', async () => {
    const app = await NestFactory.create(
      AppModule.forRoot({ httpPort: 0, host: '127.0.0.1', timeScale: 0, maxHangMs: 300, signup: true, secureCookies: false, adminToken: 'admin' }),
      { logger: false },
    );
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    try {
      const created = await fetch(`${base}/v1/admin/projects`, {
        method: 'POST',
        headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'P' }),
      });
      const { apiKey } = (await created.json()) as { apiKey: string };
      const call = (method: string, path: string, body?: unknown) =>
        fetch(`${base}${path}`, {
          method,
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });

      const template = await call('POST', '/v1/project/templates', {
        alias: 'pedido',
        name: 'Pedido enviado',
        subject: 'Tu pedido {{order}} ha salido',
        html: '<p>Hola {{name}}, tu pedido {{order}} va en camino.</p>',
        text: 'Hola {{name}}, tu pedido {{order}} va en camino.',
      });
      expect(template.status).toBe(201);
      expect(await template.json()).toMatchObject({ alias: 'pedido', variables: ['order', 'name'] });
      await call('POST', '/v1/project/templates', { alias: 'otp', channel: 'sms', body: 'Tu código es {{code}}' });
      expect(((await (await call('GET', '/v1/project/templates')).json()) as { data: Array<{ alias: string }> }).data.map((t) => t.alias)).toEqual(['otp', 'pedido']);

      const sent = await call('POST', '/v1/messages', { from: 'a@empresa.com', to: ['ana@sim.relayo.dev'], template: 'pedido', variables: { name: 'Ana', order: 1042 } });
      expect(sent.status).toBe(202);
      const { id } = (await sent.json()) as { id: string };
      const content = (await (await call('GET', `/v1/messages/${id}/content`)).json()) as { subject: string; html: string; text: string };
      expect(content).toMatchObject({ subject: 'Tu pedido 1042 ha salido', text: 'Hola Ana, tu pedido 1042 va en camino.' });

      const custom = await call('POST', '/v1/messages', {
        from: 'a@empresa.com',
        to: ['ana@sim.relayo.dev'],
        subject: 'Asunto propio',
        template: 'pedido',
        variables: { name: 'Ana', order: 7 },
      });
      const customContent = (await (await call('GET', `/v1/messages/${((await custom.json()) as { id: string }).id}/content`)).json()) as { subject: string };
      expect(customContent.subject).toBe('Asunto propio');

      const missing = await call('POST', '/v1/messages', { from: 'a@empresa.com', to: ['ana@sim.relayo.dev'], template: 'pedido', variables: { name: 'Ana' } });
      expect(missing.status).toBe(422);
      expect(((await missing.json()) as { message: string }).message).toContain('order');

      const sms = await call('POST', '/v1/sms', { to: ['+12015550100'], template: 'otp', variables: { code: '482913' } });
      expect(sms.status).toBe(202);
      const smsMessage = (await (await call('GET', `/v1/messages/${((await sms.json()) as { id: string }).id}`)).json()) as { body: string };
      expect(smsMessage.body).toBe('Tu código es 482913');

      const preview = (await (await call('POST', '/v1/project/templates/pedido/preview', { variables: { name: 'Ana' } })).json()) as { missing: string[] };
      expect(preview.missing).toEqual(['order']);
      expect((await call('DELETE', '/v1/project/templates/otp')).status).toBe(204);
      expect((await call('GET', '/v1/project/templates/otp')).status).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('the panel preview', () => {
  it('runs the same engine as the server', async () => {
    const { readFile } = await import('node:fs/promises');
    const [server, panel] = await Promise.all([readFile('src/templates/engine.ts', 'utf8'), readFile('panel/src/app/core/template-engine.ts', 'utf8')]);
    expect(panel).toBe(server);
  });
});
