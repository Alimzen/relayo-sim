import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configFromEnv } from '../src/config.js';
import { compareVersions, parseVersion, UpdateChecker, VERSION } from '../src/updates/updates.js';

const release = (over: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ tag_name: 'v0.2.0', html_url: 'https://evil.example/phish', published_at: '2026-12-01T10:00:00Z', body: '## Novedades\n- Plantillas con bloques', ...over }), { status: 200 });

const checker = (fetchImpl: typeof fetch, over: Record<string, unknown> = {}) => new UpdateChecker({ repo: 'Alimzen/relayo-sim', current: '0.1.0', fetch: fetchImpl, ...over });

describe('versions', () => {
  it('reads semantic versions, with or without the v, and rejects anything else', () => {
    expect(parseVersion('v1.4.0')?.core).toEqual([1, 4, 0]);
    expect(parseVersion('1.4.0-rc.1')?.pre).toEqual(['rc', '1']);
    for (const bad of ['1.4', 'latest', 'v1.4.0.1', '', '1.x.0']) expect(parseVersion(bad)).toBeUndefined();
  });

  it('orders them like Semantic Versioning', () => {
    const order = ['0.9.0', '0.10.0', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '2.0.0'];
    for (let i = 0; i < order.length - 1; i++) {
      expect(compareVersions(order[i]!, order[i + 1]!), `${order[i]} < ${order[i + 1]}`).toBe(-1);
      expect(compareVersions(order[i + 1]!, order[i]!)).toBe(1);
    }
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
  });

  it('knows the version running', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('update checker', () => {
  it('reports a newer release, with a link built here and the notes as text', async () => {
    const fetchImpl = vi.fn(async () => release());
    const updates = checker(fetchImpl as unknown as typeof fetch);
    await updates.check();
    expect(updates.info()).toMatchObject({
      current: '0.1.0',
      checking: true,
      updateAvailable: true,
      latest: { version: '0.2.0', url: 'https://github.com/Alimzen/relayo-sim/releases/tag/v0.2.0', publishedAt: '2026-12-01T10:00:00Z', notes: '## Novedades\n- Plantillas con bloques' },
    });
    expect(updates.info().checkedAt).toBeDefined();

    // Only the version leaves, in a generic user agent.
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/Alimzen/relayo-sim/releases/latest');
    expect((init.headers as Record<string, string>)['user-agent']).toBe('relayo-sim/0.1.0');
    expect(Object.keys(init.headers as object).sort()).toEqual(['accept', 'user-agent', 'x-github-api-version']);
  });

  it('has nothing to report when it is up to date, ahead, or nothing is published', async () => {
    for (const tag of ['v0.1.0', 'v0.0.9']) {
      const updates = checker((async () => release({ tag_name: tag })) as unknown as typeof fetch);
      await updates.check();
      expect(updates.info().updateAvailable).toBe(false);
      expect(updates.info().latest?.version).toBe(tag.slice(1));
    }
    const none = checker((async () => new Response('{}', { status: 404 })) as unknown as typeof fetch);
    await none.check();
    expect(none.info()).toMatchObject({ checking: true, updateAvailable: false });
    expect(none.info().latest).toBeUndefined();
    expect(none.info().checkedAt).toBeDefined();
  });

  it('ignores drafts, pre-releases and tags that are not versions', async () => {
    for (const over of [{ draft: true }, { prerelease: true }, { tag_name: 'nightly' }, { tag_name: undefined }]) {
      const updates = checker((async () => release(over)) as unknown as typeof fetch);
      await updates.check();
      expect(updates.info().updateAvailable).toBe(false);
      expect(updates.info().latest).toBeUndefined();
    }
  });

  it('cuts long notes', async () => {
    const updates = checker((async () => release({ body: 'x'.repeat(5000) })) as unknown as typeof fetch);
    await updates.check();
    expect(updates.info().latest?.notes).toHaveLength(2000);
  });

  it('survives GitHub failing, and keeps the last answer', async () => {
    let calls = 0;
    const updates = checker((async () => {
      calls++;
      if (calls === 1) return release();
      if (calls === 2) return new Response('rate limited', { status: 403 });
      throw new Error('offline');
    }) as unknown as typeof fetch);
    await updates.check();
    await expect(updates.check()).resolves.toBeUndefined();
    await expect(updates.check()).resolves.toBeUndefined();
    expect(updates.info()).toMatchObject({ updateAvailable: true, latest: { version: '0.2.0' } });
  });

  it('asks nothing when it is off', async () => {
    const fetchImpl = vi.fn();
    const updates = new UpdateChecker({ current: '0.1.0', fetch: fetchImpl as unknown as typeof fetch });
    updates.start();
    await updates.check();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(updates.info()).toEqual({ current: '0.1.0', checking: false, updateAvailable: false });
  });

  it('checks again on its own, and stops', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(async () => release());
      const updates = checker(fetchImpl as unknown as typeof fetch, { intervalMs: 1000 });
      updates.start();
      updates.start();
      await vi.advanceTimersByTimeAsync(2500);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      updates.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('update check settings', () => {
  it('is on by default for the project repository, and can be turned off or pointed at a fork', () => {
    expect(configFromEnv({}).updateRepo).toBe('Alimzen/relayo-sim');
    for (const off of ['false', 'FALSE', 'off', '0']) expect(configFromEnv({ UPDATE_CHECK: off }).updateRepo).toBeUndefined();
    expect(configFromEnv({ UPDATE_REPO: 'acme/relayo-fork' }).updateRepo).toBe('acme/relayo-fork');
    // docker compose passes it empty when it is not set.
    expect(configFromEnv({ UPDATE_CHECK: 'true', UPDATE_REPO: '' }).updateRepo).toBe('Alimzen/relayo-sim');
    expect(() => configFromEnv({ UPDATE_REPO: 'https://github.com/acme/x' })).toThrow(/UPDATE_REPO must look like owner\/name/);
    // A wrong repository does not matter when nothing is checked.
    expect(configFromEnv({ UPDATE_CHECK: 'false', UPDATE_REPO: 'nope' }).updateRepo).toBeUndefined();
  });
});

describe('version in the API', () => {
  const base = { httpPort: 0, host: '127.0.0.1', timeScale: 0, maxHangMs: 300, signup: true, secureCookies: false, adminToken: 'admin' };

  it('tells platform admins the version and whether a newer one exists; others get nothing', async () => {
    const fake = checker((async () => release()) as unknown as typeof fetch);
    await fake.check();
    const module = await Test.createTestingModule({ imports: [AppModule.forRoot(base)] })
      .overrideProvider(UpdateChecker)
      .useValue(fake)
      .compile();
    const app = module.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    try {
      const admin = await fetch(`${url}/v1/admin/version`, { headers: { authorization: 'Bearer admin' } });
      expect(admin.status).toBe(200);
      expect(await admin.json()).toMatchObject({ current: '0.1.0', updateAvailable: true, latest: { version: '0.2.0' } });

      expect((await fetch(`${url}/v1/admin/version`)).status).toBe(401);
      expect((await fetch(`${url}/v1/admin/version`, { headers: { authorization: 'Bearer nope' } })).status).toBe(401);

      const project = (await (await fetch(`${url}/v1/admin/projects`, {
        method: 'POST',
        headers: { authorization: 'Bearer admin', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'P' }),
      })).json()) as { apiKey: string };
      expect([401, 403]).toContain((await fetch(`${url}/v1/admin/version`, { headers: { authorization: `Bearer ${project.apiKey}` } })).status);

      // The health check says the release running, for deploys and monitors.
      expect(await (await fetch(`${url}/health`)).json()).toMatchObject({ ok: true, version: VERSION });
    } finally {
      await app.close();
    }
  });

  it('answers with checking off when the instance does not ask GitHub', async () => {
    const module = await Test.createTestingModule({ imports: [AppModule.forRoot(base)] }).compile();
    const app = module.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    try {
      const body = await (await fetch(`${await app.getUrl()}/v1/admin/version`, { headers: { authorization: 'Bearer admin' } })).json();
      expect(body).toEqual({ current: VERSION, checking: false, updateAvailable: false });
    } finally {
      await app.close();
    }
  });
});
