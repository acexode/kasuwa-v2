import { describe, expect, it } from 'vitest';
import type { ChatItem } from './chat-state';
import { contextPercent, groupItems } from './chat-blocks';

const tool = (id: string, over: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}): ChatItem => ({ kind: 'tool', id, callId: id, name: 'read_record', args: {}, state: 'done', ...over });

describe('groupItems', () => {
  it('folds consecutive plain tool calls and keeps approvals and filters standalone', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'u', text: 'hi' },
      tool('a'),
      tool('b'),
      tool('c', { state: 'pending_approval', approvalId: 'x' }),
      tool('d', { name: 'suggest_filter' }),
      { kind: 'assistant', id: 'z', text: 'ok', streaming: false },
    ];
    const blocks = groupItems(items);
    expect(blocks.map((b) => b.kind)).toEqual(['item', 'steps', 'item', 'item', 'item']);
    expect(blocks[1]).toMatchObject({ kind: 'steps', tools: [{ id: 'a' }, { id: 'b' }] });
  });
});

describe('contextPercent', () => {
  it('estimates from characters and caps at 100', () => {
    expect(contextPercent([{ kind: 'user', id: 'u', text: 'x'.repeat(4000) }], 10_000)).toBe(10);
    expect(contextPercent([{ kind: 'user', id: 'u', text: 'x'.repeat(100_000) }], 1000)).toBe(100);
    expect(contextPercent([], 1000)).toBe(0);
  });
});
