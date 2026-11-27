/** Chat view state, kept as a pure reducer so streaming behaviour is unit-testable. */
export type ToolState = 'running' | 'pending_approval' | 'done' | 'error' | 'rejected';

export type ChatItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  | { kind: 'tool'; id: string; callId: string; name: string; args: Record<string, unknown>; state: ToolState; result?: string; approvalId?: string; summary?: string; toolKind?: string }
  | { kind: 'error'; id: string; message: string; code?: string };

export type ServerEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; state: 'done' | 'error' | 'rejected'; content: string }
  | { type: 'approval_required'; approvalId: string; tool: string; kind: string; summary: string; args: Record<string, unknown> }
  | { type: 'done' }
  | { type: 'error'; message: string; code?: string }
  | { type: 'end' };

let seq = 0;
const nid = () => `i${++seq}`;

export function addUser(items: ChatItem[], text: string): ChatItem[] {
  return [...items, { kind: 'user', id: nid(), text }];
}

export function applyEvent(items: ChatItem[], e: ServerEvent): ChatItem[] {
  switch (e.type) {
    case 'text': {
      const last = items[items.length - 1];
      if (last?.kind === 'assistant' && last.streaming) return [...items.slice(0, -1), { ...last, text: last.text + e.delta }];
      return [...items, { kind: 'assistant', id: nid(), text: e.delta, streaming: true }];
    }
    case 'tool_call':
      return [...closeStream(items), { kind: 'tool', id: nid(), callId: e.id, name: e.name, args: e.args, state: 'running' }];
    case 'approval_required': {
      // The matching running card is the last tool with this name that has no approval yet.
      const idx = lastIndex(items, (x) => x.kind === 'tool' && x.state === 'running' && x.name === e.tool && !x.approvalId);
      return items.map((it, i) => (i === idx && it.kind === 'tool' ? { ...it, state: 'pending_approval' as const, approvalId: e.approvalId, summary: e.summary, toolKind: e.kind, args: e.args } : it));
    }
    case 'tool_result':
      return items.map((it) => (it.kind === 'tool' && it.callId === e.id ? { ...it, state: e.state, result: e.content } : it));
    case 'error':
      return [...closeStream(items), { kind: 'error', id: nid(), message: e.message, code: e.code }];
    case 'done':
    case 'end':
      return closeStream(items);
  }
}

function closeStream(items: ChatItem[]): ChatItem[] {
  return items.map((it) => (it.kind === 'assistant' && it.streaming ? { ...it, streaming: false } : it));
}

function lastIndex<T>(arr: T[], pred: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i] as T)) return i;
  return -1;
}

type StoredPart = { type: string; text?: string; id?: string; name?: string; args?: Record<string, unknown>; content?: string; state?: string };
export type StoredMessage = { id: string; role: string; parts: StoredPart[] };
export type PendingApproval = { id: string; tool: string; kind: string; summary: string | null; args: Record<string, unknown> };

/** Rebuilds the visible conversation from persisted messages (used when opening a thread). */
export function fromStored(messages: StoredMessage[], pending: PendingApproval[]): ChatItem[] {
  const out: ChatItem[] = [];
  const pendingByTool = [...pending];
  for (const m of messages) {
    for (const p of m.parts) {
      if (m.role === 'user' && p.type === 'text') out.push({ kind: 'user', id: nid(), text: p.text ?? '' });
      else if (m.role === 'assistant' && p.type === 'text') out.push({ kind: 'assistant', id: nid(), text: p.text ?? '', streaming: false });
      else if (m.role === 'assistant' && p.type === 'tool-call') out.push({ kind: 'tool', id: nid(), callId: p.id ?? '', name: p.name ?? '', args: p.args ?? {}, state: 'pending_approval' });
      else if (m.role === 'tool' && p.type === 'tool-result') {
        const card = out.find((x) => x.kind === 'tool' && x.callId === p.id);
        if (card?.kind === 'tool') {
          card.state = (p.state as ToolState) ?? 'done';
          card.result = p.content;
        }
      }
    }
  }
  for (const it of out) {
    if (it.kind === 'tool' && it.state === 'pending_approval') {
      const idx = pendingByTool.findIndex((a) => a.tool === it.name);
      const a = idx >= 0 ? pendingByTool.splice(idx, 1)[0] : undefined;
      if (a) Object.assign(it, { approvalId: a.id, summary: a.summary ?? undefined, toolKind: a.kind, args: a.args });
      else it.state = 'done';
    }
  }
  return out;
}
