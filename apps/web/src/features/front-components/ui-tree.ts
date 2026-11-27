/**
 * TEMP mirror of packages/shared/src/app-manifest/ui-tree.ts (the web workspace does not depend on @kasuwa/shared
 * or zod yet, same situation as lib/contracts.ts). A test in packages/shared runs both validators over the same
 * trees so they cannot drift. Replace this file with an import after the wave-1 merge.
 */
export const UI_FN_KEY = '$fn';

type Rule = (v: unknown) => boolean;
const oneOf = (...vals: unknown[]): Rule => (v) => vals.includes(v);
const str = (max: number): Rule => (v) => typeof v === 'string' && v.length <= max;
const bool: Rule = (v) => typeof v === 'boolean';
const int = (min: number, max: number): Rule => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const fn: Rule = (v) => {
  if (typeof v !== 'object' || v === null) return false;
  const keys = Object.keys(v);
  const id = (v as Record<string, unknown>)[UI_FN_KEY];
  return keys.length === 1 && typeof id === 'string' && id.length > 0 && id.length <= 64;
};

const PROPS: Record<string, Record<string, Rule>> = {
  stack: { direction: oneOf('row', 'column'), gap: int(0, 8), align: oneOf('start', 'center', 'end', 'stretch'), wrap: bool },
  text: { tone: oneOf('default', 'muted', 'danger', 'success'), weight: oneOf('normal', 'medium', 'bold') },
  heading: { level: oneOf(1, 2, 3) },
  button: { variant: oneOf('primary', 'secondary', 'ghost', 'danger', 'accent'), size: oneOf('sm', 'md', 'lg'), disabled: bool, onClick: fn },
  badge: { tone: oneOf('neutral', 'primary', 'accent', 'danger') },
  tag: { color: oneOf('gray', 'green', 'amber', 'red', 'blue', 'purple', 'pink', 'teal', 'orange', 'brown') },
  input: { value: str(10_000), placeholder: str(200), label: str(200), disabled: bool, onChange: fn },
  card: {},
  separator: {},
  banner: { tone: oneOf('info', 'success', 'warning', 'danger'), title: str(200) },
  progress: { value: (v) => typeof v === 'number' && Number.isFinite(v), max: (v) => typeof v === 'number' && v > 0, label: str(200) },
};
const LEAF = new Set(['text', 'heading', 'button', 'badge', 'tag', 'input', 'separator', 'progress']);

export type UiTree = { tag: string; props: Record<string, unknown>; children: (UiTree | string)[] };
export class UiTreeError extends Error {}

export const MAX_DEPTH = 24;
export const MAX_NODES = 2000;

export function validateUiTree(input: unknown): UiTree {
  let nodes = 0;
  const walk = (n: unknown, depth: number): UiTree => {
    if (depth > MAX_DEPTH) throw new UiTreeError('tree is nested too deeply');
    if (++nodes > MAX_NODES) throw new UiTreeError('tree has too many nodes');
    if (typeof n !== 'object' || n === null) throw new UiTreeError('node must be an object');
    const o = n as { tag?: unknown; props?: unknown; children?: unknown };
    if (typeof o.tag !== 'string' || !Object.hasOwn(PROPS, o.tag)) throw new UiTreeError(`component "${String(o.tag)}" is not allowed`);
    const rules = PROPS[o.tag]!;
    const props = (o.props ?? {}) as Record<string, unknown>;
    if (typeof props !== 'object' || Array.isArray(props)) throw new UiTreeError(`invalid props for ${o.tag}`);
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined) continue;
      const rule = Object.hasOwn(rules, k) ? rules[k] : undefined;
      if (!rule || !rule(v)) throw new UiTreeError(`invalid props for ${o.tag}: ${k}`);
      clean[k] = v;
    }
    const raw = o.children ?? [];
    if (!Array.isArray(raw)) throw new UiTreeError('children must be an array');
    const children = raw.map((c): UiTree | string => {
      if (typeof c === 'string') {
        if (c.length > 10_000) throw new UiTreeError('text is too long');
        return c;
      }
      if (LEAF.has(o.tag as string)) throw new UiTreeError(`${o.tag} only accepts text children`);
      return walk(c, depth + 1);
    });
    return { tag: o.tag, props: clean, children };
  };
  return walk(input, 0);
}
