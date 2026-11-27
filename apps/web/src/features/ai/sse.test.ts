import { describe, expect, it } from 'vitest';
import { parseSseChunk } from './sse';

describe('parseSseChunk', () => {
  it('returns complete frames and keeps the partial rest', () => {
    const r = parseSseChunk('data: {"type":"text","delta":"Hi"}\n\ndata: {"type":"te');
    expect(r.events).toEqual([{ type: 'text', delta: 'Hi' }]);
    expect(r.rest).toBe('data: {"type":"te');
    const r2 = parseSseChunk(`${r.rest}xt","delta":"!"}\n\n`);
    expect(r2.events).toEqual([{ type: 'text', delta: '!' }]);
    expect(r2.rest).toBe('');
  });

  it('ignores malformed frames and comments', () => {
    const r = parseSseChunk(': ping\n\ndata: not json\n\ndata: {"type":"end"}\n\n');
    expect(r.events).toEqual([{ type: 'end' }]);
  });
});
