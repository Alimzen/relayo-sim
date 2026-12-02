/**
 * The template language: `{{name}}`, `{{{raw}}}`, and the blocks `{{#if}}`, `{{#unless}}` and `{{#each}}`.
 *
 * It imports nothing, so the panel runs a byte-for-byte copy of this file (panel/src/app/core/template-engine.ts)
 * for its live preview; a test keeps the two equal. Edit both together.
 */

export type Variables = Record<string, unknown>;

/** A template that does not parse, or is too big to fill. The message says what to fix. */
export class TemplateSyntaxError extends Error {}

export interface FillOptions {
  /** Count a variable set to '' as missing: previews start from empty samples. */
  emptyIsMissing?: boolean;
}

const MAX_DEPTH = 10;
const MAX_STEPS = 200_000;
const MAX_OUTPUT = 2_000_000;

const NAME = String.raw`(?:this|@[a-z]+|[A-Za-z_]\w*)(?:\.\w+)*`;
const NAME_ONLY = new RegExp(`^${NAME}$`);
/** Comments, `{{{raw}}}`, and `{{name}}` or a `{{#block}}`, `{{else}}`, `{{/block}}`. Any other `{{…}}` stays as text. */
const TOKEN = new RegExp(
  String.raw`\{\{!--[\s\S]*?--\}\}|\{\{![\s\S]*?\}\}|\{\{\{\s*(${NAME})\s*\}\}\}|\{\{\s*([#/][^{}]*|else(?:\s[^{}]*)?|${NAME})\s*\}\}`,
  'g',
);
const EXPRESSION_TOKEN = new RegExp(String.raw`\s*('[^']*'|"[^"]*"|-?\d+(?:\.\d+)?|==|!=|>=|<=|>|<|${NAME})`, 'y');
const COMPARISONS = new Set(['==', '!=', '>', '>=', '<', '<=']);

type Expression =
  | { t: 'name'; path: string }
  | { t: 'value'; value: string | number | boolean | null }
  | { t: 'not'; operand: Expression }
  | { t: 'and' | 'or'; left: Expression; right: Expression }
  | { t: 'compare'; op: string; left: Expression; right: Expression };

interface IfNode {
  t: 'if';
  branches: Array<{ condition: Expression; body: Node[] }>;
  otherwise: Node[];
}
interface EachNode {
  t: 'each';
  path: string;
  body: Node[];
  otherwise: Node[];
}
type Node = { t: 'text'; value: string } | { t: 'var'; path: string; raw: boolean; source: string } | IfNode | EachNode;

const fail = (message: string): never => {
  throw new TemplateSyntaxError(message);
};

/** The tree of a text. A block tag alone on its line takes the line with it, so text emails keep no blank lines. */
function parse(src: string): Node[] {
  const root: Node[] = [];
  const stack: Array<{ kind: 'if' | 'unless' | 'each'; node: IfNode | EachNode; cur: Node[]; elsed: boolean }> = [];
  const target = () => stack.at(-1)?.cur ?? root;
  let cursor = 0;

  for (const m of src.matchAll(TOKEN)) {
    const full = m[0];
    let start = m.index;
    let end = start + full.length;
    const inner = m[2]?.trim();
    const comment = full.startsWith('{{!');
    const directive = inner !== undefined && /^(?:[#/]|else(?!\w))/.test(inner);

    if (comment || directive) {
      const lineStart = src.lastIndexOf('\n', start - 1) + 1;
      const newline = src.indexOf('\n', end);
      const lineEnd = newline === -1 ? src.length : newline;
      if (lineStart >= cursor && /^[ \t]*$/.test(src.slice(lineStart, start)) && /^[ \t\r]*$/.test(src.slice(end, lineEnd))) {
        start = lineStart;
        end = newline === -1 ? src.length : newline + 1;
      }
    }
    if (start > cursor) target().push({ t: 'text', value: src.slice(cursor, start) });
    cursor = end;

    if (comment) continue;
    if (!directive) {
      target().push({ t: 'var', path: m[1] ?? inner!, raw: m[1] !== undefined, source: full });
      continue;
    }

    const head = /^(#if|#unless|#each|\/if|\/unless|\/each|else)(?:\s+([\s\S]+))?$/.exec(inner!);
    if (!head) fail(`No entiendo «${full}»: los bloques son #if, #unless y #each`);
    const word = head![1]!;
    const arg = head![2]?.trim();

    if (word === '#if' || word === '#unless' || word === '#each') {
      if (stack.length >= MAX_DEPTH) fail(`Los bloques no pueden anidarse más de ${MAX_DEPTH} niveles`);
      if (word === '#each') {
        if (!arg || !NAME_ONLY.test(arg)) fail(`«${full}» necesita el nombre de una lista, como «{{#each pedidos}}»`);
        const node: EachNode = { t: 'each', path: arg!, body: [], otherwise: [] };
        target().push(node);
        stack.push({ kind: 'each', node, cur: node.body, elsed: false });
      } else {
        if (!arg) fail(`«${full}» necesita una condición, como «{{${word} cliente.vip}}»`);
        const condition = parseCondition(arg!);
        const node: IfNode = { t: 'if', branches: [{ condition: word === '#if' ? condition : { t: 'not', operand: condition }, body: [] }], otherwise: [] };
        target().push(node);
        stack.push({ kind: word === '#if' ? 'if' : 'unless', node, cur: node.branches[0]!.body, elsed: false });
      }
    } else if (word === 'else') {
      const top = stack.at(-1);
      if (!top) fail('«{{else}}» tiene que estar dentro de un bloque');
      if (top!.elsed) fail(`«${full}» llega después de un «{{else}}» en el mismo bloque`);
      if (arg !== undefined) {
        const chained = /^if\s+([\s\S]+)$/.exec(arg);
        if (!chained || top!.kind !== 'if') fail(`«${full}» no es válido: usa «{{else if condición}}» dentro de #if`);
        const branch = { condition: parseCondition(chained![1]!), body: [] as Node[] };
        (top!.node as IfNode).branches.push(branch);
        top!.cur = branch.body;
      } else {
        top!.elsed = true;
        top!.cur = top!.node.otherwise;
      }
    } else {
      const top = stack.at(-1);
      if (!top) fail(`«${full}» no cierra ningún bloque`);
      if (top!.kind !== word.slice(1)) fail(`«${full}» no coincide con el bloque abierto, que es #${top!.kind}`);
      stack.pop();
    }
  }
  if (cursor < src.length) target().push({ t: 'text', value: src.slice(cursor) });
  if (stack.length) fail(`Falta cerrar «{{/${stack.at(-1)!.kind}}}»`);
  return root;
}

/** `a`, `not a`, `a == 'x'`, `n >= 3`, joined with `and` / `or` (`and` first). */
function parseCondition(source: string): Expression {
  const tokens: string[] = [];
  for (let pos = 0; source.slice(pos).trim(); ) {
    EXPRESSION_TOKEN.lastIndex = pos;
    const m = EXPRESSION_TOKEN.exec(source);
    if (!m) return fail(`La condición «${source}» no es válida`);
    tokens.push(m[1]!);
    pos = EXPRESSION_TOKEN.lastIndex;
  }
  let i = 0;
  const bad = () => fail(`La condición «${source}» no es válida`);
  const operand = (): Expression => {
    const token = tokens[i++];
    if (token === undefined || COMPARISONS.has(token) || ['and', 'or', 'not'].includes(token)) return bad();
    if (token === 'true' || token === 'false') return { t: 'value', value: token === 'true' };
    if (token === 'null') return { t: 'value', value: null };
    if (token.startsWith("'") || token.startsWith('"')) return { t: 'value', value: token.slice(1, -1) };
    if (/^-?\d/.test(token)) return { t: 'value', value: Number(token) };
    return { t: 'name', path: token };
  };
  const comparison = (): Expression => {
    const left = operand();
    const op = tokens[i];
    if (op === undefined || !COMPARISONS.has(op)) return left;
    i++;
    return { t: 'compare', op, left, right: operand() };
  };
  const negation = (): Expression => (tokens[i] === 'not' ? (i++, { t: 'not', operand: negation() }) : comparison());
  const conjunction = (): Expression => {
    let left = negation();
    while (tokens[i] === 'and') (i++, (left = { t: 'and', left, right: negation() }));
    return left;
  };
  const disjunction = (): Expression => {
    let left = conjunction();
    while (tokens[i] === 'or') (i++, (left = { t: 'or', left, right: conjunction() }));
    return left;
  };
  const expression = disjunction();
  if (i < tokens.length) return bad();
  return expression;
}

/** What the blocks are looking at: the whole variables, and one more level inside each loop. */
interface Frame {
  value: unknown;
  /** The loop's name, to say which item a missing variable belongs to. */
  loop?: string;
  data?: Record<string, unknown>;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';

function descend(value: unknown, parts: string[]): unknown {
  for (const part of parts) {
    if (!isObject(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** Inside a loop the item comes first, then what is outside it. Nothing is read from prototypes. */
function resolve(frames: Frame[], path: string): unknown {
  const [head, ...rest] = path.split('.') as [string, ...string[]];
  if (head.startsWith('@')) {
    for (let i = frames.length - 1; i >= 0; i--) {
      const data = frames[i]!.data;
      if (data) return Object.hasOwn(data, head) ? data[head] : undefined;
    }
    return undefined;
  }
  if (head === 'this') return descend(frames.at(-1)!.value, rest);
  for (let i = frames.length - 1; i >= 0; i--) {
    const value = frames[i]!.value;
    if (isObject(value) && Object.hasOwn(value, head)) return descend(value[head], rest);
  }
  return undefined;
}

/** Empty things are false: nothing, `false`, `0`, `''` and `[]`. */
function truthy(value: unknown): boolean {
  return !(value === undefined || value === null || value === false || value === 0 || value === '' || Number.isNaN(value) || (Array.isArray(value) && value.length === 0));
}

function equal(a: unknown, b: unknown): boolean {
  if (a === undefined || a === null || b === undefined || b === null) return (a ?? null) === (b ?? null);
  if (isObject(a) || isObject(b)) return a === b;
  // Variables often come as text ("5"): a number and its text are equal.
  return String(a) === String(b);
}

function evaluate(e: Expression, frames: Frame[]): unknown {
  switch (e.t) {
    case 'name':
      return resolve(frames, e.path);
    case 'value':
      return e.value;
    case 'not':
      return !truthy(evaluate(e.operand, frames));
    case 'and':
      return truthy(evaluate(e.left, frames)) && truthy(evaluate(e.right, frames));
    case 'or':
      return truthy(evaluate(e.left, frames)) || truthy(evaluate(e.right, frames));
    case 'compare': {
      const left = evaluate(e.left, frames);
      const right = evaluate(e.right, frames);
      if (e.op === '==') return equal(left, right);
      if (e.op === '!=') return !equal(left, right);
      const [a, b] = [Number(left), Number(right)];
      if (left === null || right === null || left === '' || right === '' || Number.isNaN(a) || Number.isNaN(b)) return false;
      return e.op === '>' ? a > b : e.op === '>=' ? a >= b : e.op === '<' ? a < b : a <= b;
    }
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Run {
  html: boolean;
  emptyIsMissing: boolean;
  missing?: Set<string>;
  steps: number;
  size: number;
}

function run(nodes: Node[], frames: Frame[], ctx: Run): string {
  let out = '';
  const emit = (piece: string) => {
    ctx.size += piece.length;
    if (ctx.size > MAX_OUTPUT) fail('La plantilla rellena es demasiado grande (más de 2 MB)');
    out += piece;
  };
  for (const node of nodes) {
    if (++ctx.steps > MAX_STEPS) fail('La plantilla repite demasiado: revisa los bloques #each');
    if (node.t === 'text') {
      emit(node.value);
    } else if (node.t === 'var') {
      const value = resolve(frames, node.path);
      if (value === undefined || value === null || (ctx.emptyIsMissing && value === '')) {
        // Filled per recipient when a live email goes out.
        if (node.path === 'unsubscribe_url' && (value === undefined || value === null)) {
          emit(node.source);
          continue;
        }
        const loop = frames.at(-1)!.loop;
        ctx.missing?.add(loop && !node.path.startsWith('@') && node.path !== 'this' ? `${loop}[].${node.path}` : node.path);
        continue;
      }
      const string = typeof value === 'object' ? JSON.stringify(value) : String(value);
      emit(ctx.html && !node.raw ? escapeHtml(string) : string);
    } else if (node.t === 'if') {
      // A condition on something that is not there is just false: that is what optional parts are for.
      const branch = node.branches.find((b) => truthy(evaluate(b.condition, frames)));
      emit(run(branch ? branch.body : node.otherwise, frames, ctx));
    } else {
      const source = resolve(frames, node.path);
      const items: Array<[string | undefined, unknown]> = Array.isArray(source) ? source.map((v) => [undefined, v]) : isObject(source) ? Object.entries(source) : [];
      if (!items.length) {
        emit(run(node.otherwise, frames, ctx));
        continue;
      }
      items.forEach(([key, value], index) => {
        const data = { '@index': index, '@number': index + 1, '@first': index === 0, '@last': index === items.length - 1, ...(key !== undefined && { '@key': key }) };
        emit(run(node.body, [...frames, { value, loop: node.path, data }], ctx));
      });
    }
  }
  return out;
}

/**
 * Fills a text. In HTML, values are escaped unless written with three braces. A variable with no value is
 * reported in `missing` rather than left empty: a half-filled email is worse than an error. Inside `#each`,
 * a missing field is reported as `list[].field`. Throws `TemplateSyntaxError` if a block is wrong.
 */
export function fill(text: string, variables: Variables, html = false, missing?: Set<string>, options: FillOptions = {}): string {
  if (!text.includes('{{')) return text;
  const ctx: Run = { html, emptyIsMissing: options.emptyIsMissing ?? false, ...(missing && { missing }), steps: 0, size: 0 };
  return run(parse(text), [{ value: variables }], ctx);
}

/** Throws `TemplateSyntaxError` if the text has a wrong block. */
export function check(text: string): void {
  if (text.includes('{{')) parse(text);
}

function collect(nodes: Node[], names: Set<string>, inLoop: boolean): void {
  const add = (path: string) => {
    if (!inLoop && path !== 'this' && !path.startsWith('this.') && !path.startsWith('@')) names.add(path);
  };
  const walk = (e: Expression): void => {
    if (e.t === 'name') add(e.path);
    else if (e.t === 'not') walk(e.operand);
    else if (e.t === 'and' || e.t === 'or' || e.t === 'compare') (walk(e.left), walk(e.right));
  };
  for (const node of nodes) {
    if (node.t === 'var') add(node.path);
    else if (node.t === 'if') {
      for (const branch of node.branches) (walk(branch.condition), collect(branch.body, names, inLoop));
      collect(node.otherwise, names, inLoop);
    } else if (node.t === 'each') {
      add(node.path);
      // The fields of the items are the list's business, not variables of their own.
      collect(node.body, names, true);
      collect(node.otherwise, names, inLoop);
    }
  }
}

/** The variable names a text uses, in order of first use: conditions and lists count, item fields inside a list do not. */
export function variablesIn(...texts: Array<string | undefined>): string[] {
  const names = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    try {
      collect(parse(text), names, false);
    } catch (error) {
      if (!(error instanceof TemplateSyntaxError)) throw error;
      // A text with a wrong block: list its plain variables anyway.
      for (const m of text.matchAll(/\{\{\{?\s*([A-Za-z_]\w*(?:\.\w+)*)\s*\}?\}\}/g)) names.add(m[1]!);
    }
  }
  return [...names];
}
