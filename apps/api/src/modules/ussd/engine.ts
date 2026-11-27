import { z } from 'zod';
import { render } from '../chatbots/engine';

const id = z.string().min(1).max(60);
const next = id.nullish();

export const UssdNode = z.discriminatedUnion('type', [
  z.object({ id, type: z.literal('menu'), text: z.string().min(1).max(160), options: z.array(z.object({ label: z.string().min(1).max(40), next })).min(1).max(9) }),
  z.object({ id, type: z.literal('input'), text: z.string().min(1).max(160), variable: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), next }),
  z.object({ id, type: z.literal('action'), action: z.enum(['capture_lead', 'create_contact', 'create_task', 'send_sms']), params: z.record(z.string(), z.string()).default({}), next }),
  z.object({ id, type: z.literal('end'), text: z.string().max(160).default('Thank you.') }),
]);
export type UssdNode = z.infer<typeof UssdNode>;
export const UssdTree = z.object({ start: id.nullable(), nodes: z.array(UssdNode).max(100) });
export type UssdTree = z.infer<typeof UssdTree>;

export function validateTree(t: UssdTree): string[] {
  const errs: string[] = [];
  const ids = new Set(t.nodes.map((n) => n.id));
  if (ids.size !== t.nodes.length) errs.push('Node ids must be unique');
  if (!t.start || !ids.has(t.start)) errs.push('The menu needs a valid start node');
  for (const n of t.nodes) {
    const refs = n.type === 'menu' ? n.options.map((o) => o.next) : n.type === 'end' ? [] : [n.next];
    for (const r of refs) if (r && !ids.has(r)) errs.push(`Node "${n.id}" points to missing node "${r}"`);
  }
  return errs;
}

export type UssdAction = { nodeId: string; action: Extract<UssdNode, { type: 'action' }>['action']; params: Record<string, string> };
export type UssdResult = { kind: 'CON' | 'END'; text: string; vars: Record<string, string>; actions: UssdAction[] };

/**
 * Stateless replay: Africa's Talking sends the whole answer chain ("1*2*Ada") on every hop, so the screen is a pure function
 * of the tree and the answers. The service de-duplicates actions across hops.
 */
export function runUssd(tree: UssdTree, answers: string[], baseScope: Record<string, unknown> = {}): UssdResult {
  const nodes = new Map(tree.nodes.map((n) => [n.id, n]));
  const vars: Record<string, string> = {};
  const actions: UssdAction[] = [];
  let cur: string | null | undefined = tree.start;
  let prefix = '';
  let i = 0;
  const scope = () => ({ ...baseScope, vars });
  for (let guard = 0; guard < 60; guard++) {
    const n: UssdNode | undefined = cur ? nodes.get(cur) : undefined;
    if (!n) return { kind: 'END', text: 'Service unavailable. Please try again later.', vars, actions };
    if (n.type === 'end') return { kind: 'END', text: render(n.text, scope()), vars, actions };
    if (n.type === 'action') {
      actions.push({ nodeId: n.id, action: n.action, params: Object.fromEntries(Object.entries(n.params).map(([k, v]) => [k, render(v, scope())])) });
      cur = n.next;
      continue;
    }
    if (i >= answers.length) {
      if (n.type === 'menu') return { kind: 'CON', text: `${prefix}${render(n.text, scope())}\n${n.options.map((o, k) => `${k + 1}. ${o.label}`).join('\n')}`.slice(0, 182), vars, actions };
      return { kind: 'CON', text: `${prefix}${render(n.text, scope())}`.slice(0, 182), vars, actions };
    }
    const a = (answers[i] ?? '').trim();
    if (n.type === 'menu') {
      const k = /^\d+$/.test(a) ? Number(a) : NaN;
      const opt = n.options[k - 1];
      if (!opt) {
        // Wrong choice: show the same menu again and drop the bad answer from the chain.
        answers = [...answers.slice(0, i), ...answers.slice(i + 1)];
        prefix = 'Invalid choice.\n';
        continue;
      }
      i++;
      prefix = '';
      cur = opt.next;
    } else {
      if (!a) {
        answers = [...answers.slice(0, i), ...answers.slice(i + 1)];
        continue;
      }
      vars[n.variable] = a;
      i++;
      prefix = '';
      cur = n.next;
    }
  }
  return { kind: 'END', text: 'Session ended.', vars, actions };
}
