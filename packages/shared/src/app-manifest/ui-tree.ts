import { z } from 'zod';

/**
 * The only UI a sandboxed front component may produce: a tree of allow-listed host components.
 * Functions never cross the sandbox boundary; a prop that held one arrives as `{ $fn: "<id>" }`.
 */
export const UI_FN_KEY = '$fn';

const fn = z.object({ [UI_FN_KEY]: z.string().min(1).max(64) }).strict();
const text = z.string().max(10_000);
const tone = z.enum(['neutral', 'primary', 'accent', 'danger']);

export const UI_PROP_SCHEMAS = {
  stack: z.object({ direction: z.enum(['row', 'column']).optional(), gap: z.number().int().min(0).max(8).optional(), align: z.enum(['start', 'center', 'end', 'stretch']).optional(), wrap: z.boolean().optional() }).strict(),
  text: z.object({ tone: z.enum(['default', 'muted', 'danger', 'success']).optional(), weight: z.enum(['normal', 'medium', 'bold']).optional() }).strict(),
  heading: z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }).strict(),
  button: z.object({ variant: z.enum(['primary', 'secondary', 'ghost', 'danger', 'accent']).optional(), size: z.enum(['sm', 'md', 'lg']).optional(), disabled: z.boolean().optional(), onClick: fn.optional() }).strict(),
  badge: z.object({ tone: tone.optional() }).strict(),
  tag: z.object({ color: z.enum(['gray', 'green', 'amber', 'red', 'blue', 'purple', 'pink', 'teal', 'orange', 'brown']).optional() }).strict(),
  input: z.object({ value: text.optional(), placeholder: z.string().max(200).optional(), label: z.string().max(200).optional(), disabled: z.boolean().optional(), onChange: fn.optional() }).strict(),
  card: z.object({}).strict(),
  separator: z.object({}).strict(),
  banner: z.object({ tone: z.enum(['info', 'success', 'warning', 'danger']).optional(), title: z.string().max(200).optional() }).strict(),
  progress: z.object({ value: z.number(), max: z.number().positive().optional(), label: z.string().max(200).optional() }).strict(),
} as const;

export type UiTag = keyof typeof UI_PROP_SCHEMAS;
export const UI_TAGS = Object.keys(UI_PROP_SCHEMAS) as UiTag[];

/** Tags whose children must be plain text. */
const LEAF_TAGS = new Set<UiTag>(['text', 'heading', 'button', 'badge', 'tag', 'input', 'separator', 'progress']);

export type UiTree = { tag: UiTag; props: Record<string, unknown>; children: (UiTree | string)[] };

export const UI_LIMITS = { maxDepth: 24, maxNodes: 2000 } as const;

export class UiTreeError extends Error {}

/** Validates a tree received from a sandbox. Throws UiTreeError with the first problem; returns a clean copy. */
export function validateUiTree(input: unknown): UiTree {
  let nodes = 0;
  const walk = (n: unknown, depth: number): UiTree => {
    if (depth > UI_LIMITS.maxDepth) throw new UiTreeError('tree is nested too deeply');
    if (++nodes > UI_LIMITS.maxNodes) throw new UiTreeError('tree has too many nodes');
    if (typeof n !== 'object' || n === null) throw new UiTreeError('node must be an object');
    const o = n as { tag?: unknown; props?: unknown; children?: unknown };
    if (typeof o.tag !== 'string' || !Object.hasOwn(UI_PROP_SCHEMAS, o.tag)) throw new UiTreeError(`component "${String(o.tag)}" is not allowed`);
    const tag = o.tag as UiTag;
    const props = UI_PROP_SCHEMAS[tag].safeParse(o.props ?? {});
    if (!props.success) throw new UiTreeError(`invalid props for ${tag}: ${props.error.issues.map((i) => `${i.path.join('.') || '(props)'} ${i.message}`).join('; ')}`);
    const rawChildren = o.children ?? [];
    if (!Array.isArray(rawChildren)) throw new UiTreeError('children must be an array');
    const children = rawChildren.map((c): UiTree | string => {
      if (typeof c === 'string') {
        if (c.length > 10_000) throw new UiTreeError('text is too long');
        return c;
      }
      if (LEAF_TAGS.has(tag)) throw new UiTreeError(`${tag} only accepts text children`);
      return walk(c, depth + 1);
    });
    return { tag, props: props.data as Record<string, unknown>, children };
  };
  return walk(input, 0);
}
