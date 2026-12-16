/**
 * Dynamic content: a block can carry a rule and is only sent to contacts who match it. In the HTML a block is wrapped in
 * comment markers (`<!--kasuwa:if:<base64url rule>-->` … `<!--/kasuwa:if-->`). Comments are invisible in every mail client, so
 * an email that is never run through the sender (a forwarded copy, a preview with the rules off) still reads correctly.
 */
import { z } from 'zod';

export const FIELD_OPS = ['eq', 'neq', 'contains', 'empty', 'notEmpty'] as const;

export const DynamicRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('segment'), segmentId: z.string().uuid(), negate: z.boolean().optional() }),
  z.object({ kind: z.literal('field'), field: z.string().regex(/^[\w.]+$/), op: z.enum(FIELD_OPS), value: z.string().max(200).optional() }),
]);
export type DynamicRule = z.infer<typeof DynamicRule>;

const OPEN = '<!--kasuwa:if:';
const CLOSE = '<!--/kasuwa:if-->';

const b64 = {
  enc: (s: string): string => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string): string => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))),
};

export function wrapDynamic(html: string, rule: DynamicRule | undefined): string {
  return rule ? `${OPEN}${b64.enc(JSON.stringify(rule))}-->${html}${CLOSE}` : html;
}

export function hasDynamicBlocks(html: string): boolean {
  return html.includes(OPEN);
}

/** Every rule used in the HTML (so the sender can load segment memberships in one query). */
export function rulesIn(html: string): DynamicRule[] {
  const out: DynamicRule[] = [];
  for (const m of html.matchAll(/<!--kasuwa:if:([\w-]+)-->/g)) {
    const r = parseRule(m[1]!);
    if (r) out.push(r);
  }
  return out;
}

function parseRule(token: string): DynamicRule | null {
  try {
    const r = DynamicRule.safeParse(JSON.parse(b64.dec(token)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Reads a dotted path from merge data, the same way merge fields do. */
function lookup(data: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), data);
}

export type RuleContext = { data: Record<string, unknown>; segmentIds: ReadonlySet<string> };

export function ruleMatches(rule: DynamicRule, ctx: RuleContext): boolean {
  if (rule.kind === 'segment') return ctx.segmentIds.has(rule.segmentId) !== !!rule.negate;
  const raw = lookup(ctx.data, rule.field);
  const v = raw === undefined || raw === null ? '' : String(raw).trim().toLowerCase();
  const want = (rule.value ?? '').trim().toLowerCase();
  switch (rule.op) {
    case 'eq': return v === want;
    case 'neq': return v !== want;
    case 'contains': return want !== '' && v.includes(want);
    case 'empty': return v === '';
    case 'notEmpty': return v !== '';
  }
}

/**
 * Keeps the blocks whose rule matches and drops the rest, markers included. Blocks may nest. A rule that cannot be read hides its
 * block: showing content meant for a narrower audience is worse than leaving it out.
 */
export function applyDynamicBlocks(html: string, ctx: RuleContext): string {
  if (!hasDynamicBlocks(html)) return html;
  let out = '';
  let i = 0;
  // Stack of "is this level visible"; text is emitted only while every level is.
  const stack: boolean[] = [];
  const visible = () => stack.every(Boolean);
  while (i < html.length) {
    const open = html.indexOf(OPEN, i);
    const close = html.indexOf(CLOSE, i);
    const next = open === -1 ? close : close === -1 ? open : Math.min(open, close);
    if (next === -1) {
      if (visible()) out += html.slice(i);
      break;
    }
    if (visible()) out += html.slice(i, next);
    if (next === close) {
      stack.pop();
      i = close + CLOSE.length;
    } else {
      const end = html.indexOf('-->', open);
      const token = html.slice(open + OPEN.length, end);
      const rule = parseRule(token);
      stack.push(rule ? ruleMatches(rule, ctx) : false);
      i = end + 3;
    }
  }
  return out;
}
