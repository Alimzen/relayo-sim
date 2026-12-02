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

  it('keeps the existing detail route of messages', () => {
    expect(paths).toContain('messages/:id');
  });
});
