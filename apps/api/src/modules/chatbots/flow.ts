import { z } from 'zod';

/** No-code bot flow: a directed graph of nodes. Shared by the builder UI (JSON) and the runtime. */
const id = z.string().min(1).max(60);
const next = id.nullish();

export const BotNode = z.discriminatedUnion('type', [
  z.object({ id, type: z.literal('message'), text: z.string().min(1).max(4000), next }),
  z.object({ id, type: z.literal('question'), text: z.string().min(1).max(4000), variable: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), validate: z.enum(['text', 'number', 'email', 'phone']).default('text'), retryText: z.string().max(1000).optional(), next }),
  z.object({
    id, type: z.literal('buttons'), text: z.string().min(1).max(1024), variable: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).optional(),
    buttons: z.array(z.object({ id, title: z.string().min(1).max(24), next })).min(1).max(10), fallbackText: z.string().max(1000).optional(),
  }),
  z.object({
    id, type: z.literal('condition'), variable: z.string().min(1),
    rules: z.array(z.object({ op: z.enum(['eq', 'neq', 'contains', 'gt', 'lt', 'exists']), value: z.string().optional(), next: id })).min(1), else: next,
  }),
  z.object({ id, type: z.literal('set_field'), target: z.enum(['conversation', 'person']), field: z.string().min(1), value: z.string(), next }),
  z.object({ id, type: z.literal('handoff'), text: z.string().max(2000).optional(), queueId: z.string().uuid().nullish(), note: z.string().max(2000).optional() }),
  z.object({ id, type: z.literal('ai_answer'), text: z.string().max(2000).optional(), question: z.string().max(2000).optional(), maxTurns: z.number().int().min(1).max(20).default(5), exitKeywords: z.array(z.string()).default(['menu', 'agent', 'human']), noAnswerNext: next, next }),
  z.object({ id, type: z.literal('end'), text: z.string().max(2000).optional() }),
]);
export type BotNode = z.infer<typeof BotNode>;

export const BotFlow = z.object({ start: id.nullable(), nodes: z.array(BotNode).max(200) });
export type BotFlow = z.infer<typeof BotFlow>;

/** Returns human-readable problems; empty means the flow can go live. */
export function validateFlow(flow: BotFlow): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  for (const n of flow.nodes) {
    if (ids.has(n.id)) errs.push(`Duplicate node id "${n.id}"`);
    ids.add(n.id);
  }
  if (!flow.start) errs.push('The flow has no start node');
  else if (!ids.has(flow.start)) errs.push(`Start node "${flow.start}" does not exist`);
  const refs = (n: BotNode): (string | null | undefined)[] => {
    switch (n.type) {
      case 'buttons': return n.buttons.map((b) => b.next);
      case 'condition': return [...n.rules.map((r) => r.next), n.else];
      case 'ai_answer': return [n.next, n.noAnswerNext];
      case 'handoff': case 'end': return [];
      default: return [n.next];
    }
  };
  for (const n of flow.nodes) for (const r of refs(n)) if (r && !ids.has(r)) errs.push(`Node "${n.id}" points to missing node "${r}"`);
  // Unreachable nodes are almost always a wiring mistake in the builder.
  if (flow.start && ids.has(flow.start)) {
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const stack = [flow.start];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const n = byId.get(cur);
      if (n) for (const r of refs(n)) if (r) stack.push(r);
    }
    for (const n of flow.nodes) if (!seen.has(n.id)) errs.push(`Node "${n.id}" is not reachable from the start`);
  }
  return errs;
}
