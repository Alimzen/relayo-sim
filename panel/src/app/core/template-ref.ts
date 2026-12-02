import type { Template } from './types';

type Ref = Pick<Template, 'id' | 'alias'>;

/**
 * What names a template in its address: the alias, which is readable and what sends use. An alias of "new" would
 * collide with the creation page (/templates/new), so that one is addressed by its id; the API accepts both.
 */
export function templateRef(template: Ref): string {
  return template.alias === 'new' ? template.id : template.alias;
}

/** The router link to a template's page; `'edit'` for its editor. */
export function templatePath(template: Ref, ...more: string[]): string[] {
  return ['/templates', templateRef(template), ...more];
}
