import { routes } from './app.routes';

const inShell = (routes.find((r) => r.path === '' && r.children)?.children ?? []);
const paths = inShell.map((r) => r.path);

describe('panel routes', () => {
  it('gives every template its own pages, with "new" before ":ref" so it is not read as an alias', () => {
    for (const path of ['templates', 'templates/new', 'templates/:ref', 'templates/:ref/edit']) expect(paths).toContain(path);
    expect(paths.indexOf('templates/new')).toBeLessThan(paths.indexOf('templates/:ref'));
  });

  it('asks before leaving an editor with unsaved changes', () => {
    for (const path of ['templates/new', 'templates/:ref/edit']) {
      expect(inShell.find((r) => r.path === path)?.canDeactivate?.length, path).toBe(1);
    }
    expect(inShell.find((r) => r.path === 'templates/:ref')?.canDeactivate).toBeUndefined();
  });

  it('gives keys, connections and domains their own pages, with the static routes before \":id\"', () => {
    for (const section of ['keys', 'connections', 'domains']) {
      for (const path of [section, `${section}/new`, `${section}/:id`]) expect(paths, path).toContain(path);
      expect(paths.indexOf(`${section}/new`), section).toBeLessThan(paths.indexOf(`${section}/:id`));
    }
    expect(paths).toContain('connections/:id/edit');
  });

  it('asks before leaving a connection form with unsaved changes', () => {
    for (const path of ['connections/new', 'connections/:id/edit']) {
      expect(inShell.find((r) => r.path === path)?.canDeactivate?.length, path).toBe(1);
    }
  });

  it('gives webhook endpoints and deliveries, scheduled sends and received emails their own pages', () => {
    for (const path of ['webhooks/endpoints/new', 'webhooks/endpoints/:id', 'webhooks/endpoints/:id/edit', 'webhooks/deliveries/:id', 'scheduled/:id', 'inbox/:id']) {
      expect(paths, path).toContain(path);
    }
    expect(paths.indexOf('webhooks/endpoints/new')).toBeLessThan(paths.indexOf('webhooks/endpoints/:id'));
  });

  it('asks before leaving an endpoint form with unsaved changes', () => {
    for (const path of ['webhooks/endpoints/new', 'webhooks/endpoints/:id/edit']) {
      expect(inShell.find((r) => r.path === path)?.canDeactivate?.length, path).toBe(1);
    }
  });

  it('keeps the existing detail route of messages', () => {
    expect(paths).toContain('messages/:id');
  });
});
