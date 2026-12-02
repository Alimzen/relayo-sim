import { templatePath, templateRef } from './template-ref';

describe('template addresses', () => {
  it('uses the alias, and the id for the one alias the creation page takes', () => {
    expect(templateRef({ id: 'tpl_1', alias: 'bienvenida' })).toBe('bienvenida');
    expect(templateRef({ id: 'tpl_2', alias: 'new' })).toBe('tpl_2');
  });

  it('builds the links of its pages', () => {
    expect(templatePath({ id: 'tpl_1', alias: 'bienvenida' })).toEqual(['/templates', 'bienvenida']);
    expect(templatePath({ id: 'tpl_1', alias: 'bienvenida' }, 'edit')).toEqual(['/templates', 'bienvenida', 'edit']);
    expect(templatePath({ id: 'tpl_2', alias: 'new' }, 'edit')).toEqual(['/templates', 'tpl_2', 'edit']);
  });
});
