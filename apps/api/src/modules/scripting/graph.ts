import { createHash } from 'node:crypto';
import { z } from 'zod';

/** Agent call-script graph: pure types, validation, template rendering and branching. No I/O. */

export const FORM_TARGETS = ['person', 'company', 'opportunity', 'lead', 'ticket'] as const;
const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const next = id.optional();
/** Shared, optional: the step's display name in the editor, and "read word for word". Additive to the original shape. */
const name = z.string().max(80).optional();
const verbatim = z.boolean().optional();

const Say = z.object({ id, type: z.literal('say'), name, verbatim, text: z.string(), next });
const Question = z.object({
  id, type: z.literal('question'), name, text: z.string(), variable: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/), answerType: z.enum(['text', 'choice', 'yesno']).default('text'),
  options: z.array(z.string().min(1)).max(20).optional(), required: z.boolean().default(true), next,
});
const Compare = z.object({ label: z.string().max(60).optional(), equals: z.string().optional(), in: z.array(z.string()).optional(), gt: z.number().optional(), lt: z.number().optional(), contains: z.string().optional(), next: id });
const Branch = z.object({ id, type: z.literal('branch'), name, variable: z.string().min(1), cases: z.array(Compare).max(20), default: next, defaultLabel: z.string().max(60).optional() });
const Form = z.object({
  id, type: z.literal('form'), name, title: z.string(), text: z.string().optional(),
  fields: z.array(z.object({ object: z.enum(FORM_TARGETS), field: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/), label: z.string().min(1), kind: z.enum(['text', 'number', 'date', 'money']).optional(), required: z.boolean().default(false) })).max(30), next,
});
const Compliance = z.object({ id, type: z.literal('compliance'), name, verbatim, text: z.string(), next });
/** The agent reads the text aloud, then records Yes or No. */
const Consent = z.object({ id, type: z.literal('consent'), name, verbatim, text: z.string(), next });
const Callback = z.object({ id, type: z.literal('callback'), name, text: z.string().optional(), next });
/** Hands the caller to a queue or a person; the script ends there. */
const Transfer = z.object({ id, type: z.literal('transfer'), name, target: z.string().max(120), text: z.string().optional() });
const End = z.object({ id, type: z.literal('end'), name, text: z.string().optional() });

export const ScriptNode = z.discriminatedUnion('type', [Say, Question, Branch, Form, Compliance, Consent, Callback, Transfer, End]);
export type ScriptNodeT = z.infer<typeof ScriptNode>;
/** `translations[language][nodeId]` replaces a step's text for that language; the node text is the base language. */
export const ScriptGraph = z.object({ start: id, nodes: z.array(ScriptNode).min(1).max(300), translations: z.record(z.string().min(2).max(8), z.record(z.string(), z.string())).optional() });
export type ScriptGraphT = z.infer<typeof ScriptGraph>;

export type GraphIssue = { node?: string; message: string };

/** Structural checks the schema cannot express. Empty list means the graph can be published. */
export function validateGraph(g: ScriptGraphT): GraphIssue[] {
  const issues: GraphIssue[] = [];
  const byId = new Map<string, ScriptNodeT>();
  for (const n of g.nodes) {
    if (byId.has(n.id)) issues.push({ node: n.id, message: 'Duplicate node id' });
    byId.set(n.id, n);
  }
  if (!byId.has(g.start)) issues.push({ message: `Start node "${g.start}" does not exist` });
  const targets = (n: ScriptNodeT): (string | undefined)[] => (n.type === 'branch' ? [...n.cases.map((c) => c.next), n.default] : n.type === 'end' || n.type === 'transfer' ? [] : [n.next]);
  for (const n of g.nodes) {
    for (const t of targets(n)) if (t && !byId.has(t)) issues.push({ node: n.id, message: `Points to missing node "${t}"` });
    if (n.type !== 'end' && n.type !== 'transfer' && n.type !== 'branch' && !n.next) issues.push({ node: n.id, message: 'Has no next step (add one or end the script here)' });
    // Drafts may be saved half-written (the editor autosaves); these gaps only block publishing.
    if ((n.type === 'say' || n.type === 'question' || n.type === 'compliance' || n.type === 'consent') && !n.text.trim()) issues.push({ node: n.id, message: 'Has no text to read' });
    if (n.type === 'form' && !n.fields.length) issues.push({ node: n.id, message: 'Needs at least one field' });
    if (n.type === 'branch' && !n.cases.length) issues.push({ node: n.id, message: 'Needs at least one case' });
    if (n.type === 'transfer' && !n.target.trim()) issues.push({ node: n.id, message: 'Needs a queue or person to transfer to' });
    if (n.type === 'question' && n.answerType === 'choice' && !(n.options?.length)) issues.push({ node: n.id, message: 'A choice question needs options' });
  }
  // Every node must be reachable from the start, and an end must be reachable from it.
  const seen = new Set<string>();
  const stack = byId.has(g.start) ? [g.start] : [];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const n = byId.get(cur);
    if (n) for (const t of targets(n)) if (t && byId.has(t)) stack.push(t);
  }
  for (const n of g.nodes) if (!seen.has(n.id)) issues.push({ node: n.id, message: 'Unreachable from the start' });
  if (![...seen].some((s) => byId.get(s)?.type === 'end' || byId.get(s)?.type === 'transfer')) issues.push({ message: 'No end node is reachable' });
  return issues;
}

/** Replaces `{{a.b}}` and `{a.b}` with values from `vars`; unknown names render empty so a gap never shows raw braces to a customer. */
export function renderTemplate(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}|\{([A-Za-z][A-Za-z0-9_.]*)\}/g, (_m, a: string | undefined, b: string | undefined) => {
    const path = (a ?? b)!;
    let cur: unknown = vars;
    for (const k of path.split('.')) cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[k] : undefined;
    return cur === undefined || cur === null ? '' : String(cur);
  });
}

/** First matching case wins, else the default. `variable` reads from answers first, then record variables. */
export function chooseBranch(n: Extract<ScriptNodeT, { type: 'branch' }>, vars: Record<string, unknown>): string | undefined {
  let v: unknown = vars;
  for (const k of n.variable.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  const s = v === undefined || v === null ? '' : String(v);
  for (const c of n.cases) {
    if (c.equals !== undefined && s.toLowerCase() === c.equals.toLowerCase()) return c.next;
    if (c.in && c.in.some((x) => x.toLowerCase() === s.toLowerCase())) return c.next;
    if (c.contains !== undefined && s.toLowerCase().includes(c.contains.toLowerCase())) return c.next;
    const num = Number(s);
    if (s !== '' && Number.isFinite(num) && ((c.gt !== undefined && num > c.gt) || (c.lt !== undefined && num < c.lt))) return c.next;
  }
  return n.default;
}

/** Deterministic weighted pick: the same seed (a call id) always gets the same variant. */
export function pickVariant<T extends { weight: number }>(versions: T[], seed: string): T | undefined {
  const live = versions.filter((v) => v.weight > 0);
  if (!live.length) return versions[0];
  const total = live.reduce((a, v) => a + v.weight, 0);
  let roll = createHash('sha256').update(seed).digest().readUInt32BE(0) % total;
  for (const v of live) {
    if (roll < v.weight) return v;
    roll -= v.weight;
  }
  return live[live.length - 1];
}
