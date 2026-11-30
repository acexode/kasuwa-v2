import type { BotFlow, BotNode } from './flow';

export type BotState = {
  nodeId: string | null;
  vars: Record<string, string>;
  waiting: 'question' | 'buttons' | 'ai' | null;
  retries: number;
  aiTurns: number;
  /** The message that started the session, offered to an AI node that has no prompt of its own. */
  fresh?: string | null;
};

export type BotOutput =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: { id: string; title: string }[] }
  | { kind: 'set_field'; target: 'conversation' | 'person'; field: string; value: string }
  | { kind: 'handoff'; text?: string; note?: string; queueId?: string | null }
  | { kind: 'end'; text?: string };

export type BotInput = { text?: string; replyId?: string } | null;
export type BotEffects = { answer(question: string): Promise<{ answer: string; citations?: { title: string }[] } | null>; scope: Record<string, unknown> };
export type BotResult = { state: BotState; outputs: BotOutput[]; status: 'ACTIVE' | 'DONE' | 'HANDED_OFF' };

export const initialState = (flow: BotFlow, firstMessage?: string | null): BotState => ({ nodeId: flow.start, vars: {}, waiting: null, retries: 0, aiTurns: 0, fresh: firstMessage ?? null });

const MAX_STEPS = 40;
const dig = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);

/** `{{vars.name}}`, `{{contact.firstName}}`, `{{input}}`; unknown paths render empty. */
export function render(text: string, scope: Record<string, unknown>): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, p: string) => {
    const v = dig(scope, p);
    return v === undefined || v === null ? '' : String(v);
  });
}

const VALIDATORS: Record<string, (s: string) => boolean> = {
  text: (s) => s.trim().length > 0,
  number: (s) => /^-?\d+(\.\d+)?$/.test(s.trim()),
  email: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()),
  phone: (s) => s.replace(/\D/g, '').length >= 8,
};

function matches(op: string, actual: string | undefined, expected: string | undefined): boolean {
  const a = actual ?? '';
  switch (op) {
    case 'eq': return a.toLowerCase() === (expected ?? '').toLowerCase();
    case 'neq': return a.toLowerCase() !== (expected ?? '').toLowerCase();
    case 'contains': return a.toLowerCase().includes((expected ?? '').toLowerCase());
    case 'gt': return Number(a) > Number(expected);
    case 'lt': return Number(a) < Number(expected);
    case 'exists': return a.length > 0;
    default: return false;
  }
}

const scopeOf = (state: BotState, eff: BotEffects, input: BotInput): Record<string, unknown> => ({ ...eff.scope, vars: state.vars, input: input?.text ?? state.fresh ?? '' });

/** Picks a button from a reply id, the exact title, or a typed number ("2"). */
export function matchButton(node: Extract<BotNode, { type: 'buttons' }>, input: { text?: string; replyId?: string }): Extract<BotNode, { type: 'buttons' }>['buttons'][number] | undefined {
  if (input.replyId) {
    const hit = node.buttons.find((b) => b.id === input.replyId);
    if (hit) return hit;
  }
  const t = (input.text ?? '').trim().toLowerCase();
  if (!t) return undefined;
  const byTitle = node.buttons.find((b) => b.title.toLowerCase() === t);
  if (byTitle) return byTitle;
  const n = /^\d+$/.test(t) ? Number(t) : NaN;
  return Number.isInteger(n) ? node.buttons[n - 1] : undefined;
}

/**
 * Runs the flow until it needs the contact's reply (or ends). Pure apart from `effects.answer` (the AI node); the caller
 * performs the outputs (sending, field writes, handoff), so the same engine drives the live runtime and the builder's simulator.
 */
export async function advance(flow: BotFlow, from: BotState, input: BotInput, eff: BotEffects): Promise<BotResult> {
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const state: BotState = { ...from, vars: { ...from.vars } };
  const outputs: BotOutput[] = [];
  let status: BotResult['status'] = 'ACTIVE';
  let pending = input;

  const finish = (s: BotResult['status']): BotResult => ({ state: { ...state, waiting: null, nodeId: null }, outputs, status: s });

  // 1. Consume the reply the previous step was waiting for.
  if (state.waiting && state.nodeId) {
    const node = nodes.get(state.nodeId);
    if (!node || !pending) return { state, outputs, status };
    const text = (pending.text ?? '').trim();
    if (node.type === 'question') {
      if (!VALIDATORS[node.validate]!(text)) {
        state.retries++;
        outputs.push({ kind: 'text', text: render(node.retryText ?? 'Sorry, that does not look right. Please try again.', scopeOf(state, eff, pending)) });
        return { state, outputs, status };
      }
      state.vars[node.variable] = text;
      state.nodeId = node.next ?? null;
    } else if (node.type === 'buttons') {
      const b = matchButton(node, pending);
      if (!b) {
        state.retries++;
        outputs.push({ kind: 'buttons', text: node.fallbackText ?? node.text, buttons: node.buttons.map(({ id, title }) => ({ id, title })) });
        return { state, outputs, status };
      }
      if (node.variable) state.vars[node.variable] = b.title;
      state.nodeId = b.next ?? null;
    } else if (node.type === 'ai_answer') {
      const exit = node.exitKeywords.some((k) => text.toLowerCase() === k.toLowerCase());
      if (exit) {
        state.nodeId = node.next ?? null;
      } else {
        const res = await eff.answer(render(node.question ?? '{{input}}', { ...scopeOf(state, eff, pending), input: text }));
        state.aiTurns++;
        if (res) {
          const cites = res.citations?.length ? `\n\nSources: ${res.citations.map((c) => c.title).join(', ')}` : '';
          outputs.push({ kind: 'text', text: res.answer + cites });
          if (state.aiTurns < node.maxTurns) return { state, outputs, status };
          state.nodeId = node.next ?? null;
        } else {
          state.nodeId = node.noAnswerNext ?? node.next ?? null;
        }
      }
    }
    state.waiting = null;
    state.retries = 0;
    state.aiTurns = 0;
    pending = null;
  }

  // 2. Run forward until the next wait.
  for (let steps = 0; steps < MAX_STEPS; steps++) {
    const node = state.nodeId ? nodes.get(state.nodeId) : undefined;
    if (!node) return finish('DONE');
    const scope = scopeOf(state, eff, pending);
    switch (node.type) {
      case 'message':
        outputs.push({ kind: 'text', text: render(node.text, scope) });
        state.nodeId = node.next ?? null;
        break;
      case 'question':
        outputs.push({ kind: 'text', text: render(node.text, scope) });
        state.waiting = 'question';
        return { state, outputs, status };
      case 'buttons':
        outputs.push({ kind: 'buttons', text: render(node.text, scope), buttons: node.buttons.map(({ id: bid, title }) => ({ id: bid, title })) });
        state.waiting = 'buttons';
        return { state, outputs, status };
      case 'condition': {
        const actual = String(dig(scope, node.variable) ?? dig(state.vars, node.variable) ?? '');
        const rule = node.rules.find((r) => matches(r.op, actual, r.value === undefined ? undefined : render(r.value, scope)));
        state.nodeId = rule?.next ?? node.else ?? null;
        break;
      }
      case 'set_field':
        outputs.push({ kind: 'set_field', target: node.target, field: node.field, value: render(node.value, scope) });
        state.nodeId = node.next ?? null;
        break;
      case 'handoff':
        outputs.push({ kind: 'handoff', text: node.text ? render(node.text, scope) : undefined, note: node.note ? render(node.note, scope) : undefined, queueId: node.queueId });
        status = 'HANDED_OFF';
        return finish(status);
      case 'ai_answer': {
        const seed = state.fresh && !node.text ? state.fresh : null;
        if (node.text) outputs.push({ kind: 'text', text: render(node.text, scope) });
        state.waiting = 'ai';
        state.fresh = null;
        if (seed) {
          const res = await eff.answer(render(node.question ?? '{{input}}', { ...scope, input: seed }));
          state.aiTurns++;
          if (res) {
            outputs.push({ kind: 'text', text: res.answer });
            return { state, outputs, status };
          }
          state.waiting = null;
          state.nodeId = node.noAnswerNext ?? node.next ?? null;
          break;
        }
        return { state, outputs, status };
      }
      case 'end':
        if (node.text) outputs.push({ kind: 'end', text: render(node.text, scope) });
        else outputs.push({ kind: 'end' });
        return finish('DONE');
    }
  }
  outputs.push({ kind: 'handoff', text: undefined, note: 'Bot flow looped without waiting for a reply' });
  return finish('HANDED_OFF');
}
