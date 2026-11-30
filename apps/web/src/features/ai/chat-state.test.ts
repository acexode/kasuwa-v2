import { describe, expect, it } from 'vitest';
import { addUser, applyEvent, fromStored, type ChatItem } from './chat-state';

describe('chat state', () => {
  it('streams text into one assistant message and closes it on done', () => {
    let s: ChatItem[] = addUser([], 'hi');
    s = applyEvent(s, { type: 'text', delta: 'Hel' });
    s = applyEvent(s, { type: 'text', delta: 'lo' });
    expect(s).toHaveLength(2);
    expect(s[1]).toMatchObject({ kind: 'assistant', text: 'Hello', streaming: true });
    s = applyEvent(s, { type: 'done' });
    expect(s[1]).toMatchObject({ streaming: false });
  });

  it('moves a tool card through approval to its result', () => {
    let s: ChatItem[] = [];
    s = applyEvent(s, { type: 'tool_call', id: 'c1', name: 'update_record', args: { id: '1' } });
    s = applyEvent(s, { type: 'approval_required', approvalId: 'a1', tool: 'update_record', kind: 'write', summary: 'Update person 1', args: { id: '1' } });
    expect(s[0]).toMatchObject({ kind: 'tool', state: 'pending_approval', approvalId: 'a1', summary: 'Update person 1' });
    s = applyEvent(s, { type: 'tool_result', id: 'c1', name: 'update_record', state: 'done', content: '{}' });
    expect(s[0]).toMatchObject({ state: 'done', result: '{}' });
  });

  it('shows errors and rebuilds a thread with a pending approval', () => {
    expect(applyEvent([], { type: 'error', message: 'boom' })[0]).toMatchObject({ kind: 'error', message: 'boom' });
    const items = fromStored(
      [
        { id: '1', role: 'user', parts: [{ type: 'text', text: 'do it' }] },
        { id: '2', role: 'assistant', parts: [{ type: 'tool-call', id: 'c1', name: 'delete_record', args: { id: 'x' } }] },
      ],
      [{ id: 'a9', tool: 'delete_record', kind: 'write', summary: 'Delete x', args: { id: 'x' } }],
    );
    expect(items[1]).toMatchObject({ kind: 'tool', state: 'pending_approval', approvalId: 'a9' });
  });
});
