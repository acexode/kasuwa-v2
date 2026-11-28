import { describe, expect, it } from 'vitest';
import { insertNode, removeNode, type Flow } from './flow-model';

const flow: Flow = { start: 'a', nodes: [{ id: 'a', type: 'message', text: 'hi', next: 'b' }, { id: 'b', type: 'buttons', text: 'pick', buttons: [{ id: 'x', title: 'X', next: 'c' }] }, { id: 'c', type: 'end' }] };

describe('chatbot flow model', () => {
  it('splices a node into the start link and keeps the old start after it', () => {
    const r = insertNode(flow, 'message', { from: null, slot: 'next' });
    expect(r.flow.start).toBe(r.id);
    expect(r.flow.nodes.find((n) => n.id === r.id)!.next).toBe('a');
  });
  it('splices into a button branch', () => {
    const r = insertNode(flow, 'question', { from: 'b', slot: 'button', key: 'x' });
    expect((r.flow.nodes.find((n) => n.id === 'b')!.buttons as { next: string }[])[0]!.next).toBe(r.id);
    expect(r.flow.nodes.find((n) => n.id === r.id)!.next).toBe('c');
  });
  it('removes a node and reconnects its parents', () => {
    const out = removeNode(flow, 'a');
    expect(out.start).toBe('b');
    expect(out.nodes.some((n) => n.id === 'a')).toBe(false);
  });
});
