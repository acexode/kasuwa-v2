import { describe, expect, it } from 'vitest';
import { parseQuickReplies, quickRepliesText } from './quick-replies';

describe('webchat quick replies', () => {
  it('keeps one trimmed reply per line, drops blanks and repeats, and stops at six', () => {
    expect(parseQuickReplies('  Track my order \n\nTrack my order\nTalk to a person\n1\n2\n3\n4\n5')).toEqual(['Track my order', 'Talk to a person', '1', '2', '3', '4']);
  });
  it('round-trips through the account config', () => {
    expect(quickRepliesText({ quickReplies: ['A', 'B', 3] })).toBe('A\nB');
    expect(quickRepliesText(undefined)).toBe('');
  });
});
