export type BotNode = { id: string; type: string; [k: string]: unknown };
export type Flow = { start: string | null; nodes: BotNode[] };

export const NODE_TYPES = ['message', 'question', 'buttons', 'condition', 'set_field', 'handoff', 'ai_answer', 'end'] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Starter node per type. */
export function newNode(type: NodeType, id: string): BotNode {
  switch (type) {
    case 'message': return { id, type, text: '' };
    case 'question': return { id, type, text: '', variable: 'answer', validate: 'text' };
    case 'buttons': return { id, type, text: '', buttons: [{ id: 'yes', title: 'Yes' }, { id: 'no', title: 'No' }] };
    case 'condition': return { id, type, variable: 'vars.answer', rules: [{ op: 'eq', value: '' }] };
    case 'set_field': return { id, type, target: 'conversation', field: 'priority', value: 'HIGH' };
    case 'handoff': return { id, type, text: '' };
    case 'ai_answer': return { id, type, text: '', maxTurns: 5, exitKeywords: ['menu', 'agent', 'human'] };
    case 'end': return { id, type };
  }
}

/** Links each node to the next one in list order unless it already points somewhere. */
export function chainLinear(nodes: BotNode[]): BotNode[] {
  return nodes.map((n, i) => {
    const next = nodes[i + 1]?.id;
    if (!next || ['handoff', 'end', 'buttons', 'condition'].includes(n.type) || n.next) return n;
    return { ...n, next };
  });
}

/** An outgoing link: the start of the flow, a node's `next`, a button, a condition rule, or a condition's `else`. */
export type Slot = { from: string | null; slot: 'next' | 'else' | 'button' | 'rule'; key?: string | number };

const TERMINAL = new Set(['handoff', 'end']);

export const slotTarget = (flow: Flow, at: Slot): string | undefined => {
  if (at.from === null) return flow.start ?? undefined;
  const n = flow.nodes.find((x) => x.id === at.from);
  if (!n) return undefined;
  if (at.slot === 'button') return ((n.buttons as { id: string; next?: string }[] | undefined) ?? []).find((b) => b.id === at.key)?.next;
  if (at.slot === 'rule') return ((n.rules as { next?: string }[] | undefined) ?? [])[Number(at.key)]?.next;
  if (at.slot === 'else') return n.else as string | undefined;
  return n.next as string | undefined;
};

const setTarget = (flow: Flow, at: Slot, to: string | undefined): Flow => {
  if (at.from === null) return { ...flow, start: to ?? null };
  return {
    ...flow,
    nodes: flow.nodes.map((n) => {
      if (n.id !== at.from) return n;
      if (at.slot === 'button') return { ...n, buttons: (n.buttons as { id: string; next?: string }[]).map((b) => (b.id === at.key ? { ...b, next: to } : b)) };
      if (at.slot === 'rule') return { ...n, rules: (n.rules as { next?: string }[]).map((r, i) => (i === Number(at.key) ? { ...r, next: to } : r)) };
      if (at.slot === 'else') return { ...n, else: to };
      return { ...n, next: to };
    }),
  };
};

export function newNodeId(flow: Flow, type: string): string {
  let n = flow.nodes.length + 1;
  while (flow.nodes.some((x) => x.id === `${type}_${n}`)) n++;
  return `${type}_${n}`;
}

/** Puts a new node on a link; what was there follows the new node (unless it ends the conversation). */
export function insertNode(flow: Flow, type: NodeType, at: Slot): { flow: Flow; id: string } {
  const id = newNodeId(flow, type);
  const old = slotTarget(flow, at);
  const node = newNode(type, id);
  if (old && !TERMINAL.has(type) && type !== 'buttons' && type !== 'condition') node.next = old;
  return { flow: setTarget({ ...flow, nodes: [...flow.nodes, node] }, at, id), id };
}

/** Removes a node and reconnects its parents to its own `next`. */
export function removeNode(flow: Flow, id: string): Flow {
  const gone = flow.nodes.find((n) => n.id === id);
  if (!gone) return flow;
  const after = gone.next as string | undefined;
  const fix = (v: unknown) => (v === id ? after : v);
  return {
    start: flow.start === id ? after ?? null : flow.start,
    nodes: flow.nodes.filter((n) => n.id !== id).map((n) => ({
      ...n,
      ...(n.next !== undefined ? { next: fix(n.next) } : {}),
      ...(n.else !== undefined ? { else: fix(n.else) } : {}),
      ...(n.noAnswerNext !== undefined ? { noAnswerNext: fix(n.noAnswerNext) } : {}),
      ...(Array.isArray(n.buttons) ? { buttons: (n.buttons as { next?: string }[]).map((b) => ({ ...b, next: fix(b.next) as string | undefined })) } : {}),
      ...(Array.isArray(n.rules) ? { rules: (n.rules as { next?: string }[]).map((r) => ({ ...r, next: fix(r.next) as string | undefined })) } : {}),
    })),
  };
}
