import { describe, expect, it } from 'vitest';
import { resolveTemplates } from './template';

describe('resolveTemplates', () => {
  const scope = { trigger: { name: 'Ada', n: 5, tags: ['a', 'b'], rec: { x: 1 } }, steps: { s1: { output: { id: 'x' } } } };
  it('interpolates strings and keeps types for whole tokens', () => {
    expect(resolveTemplates('Hi {{trigger.name}}!', scope)).toBe('Hi Ada!');
    expect(resolveTemplates('{{trigger.n}}', scope)).toBe(5);
    expect(resolveTemplates('{{trigger.rec}}', scope)).toEqual({ x: 1 });
    expect(resolveTemplates('{{trigger.tags[1]}}', scope)).toBe('b');
    expect(resolveTemplates({ a: ['{{steps.s1.output.id}}'], b: 3 }, scope)).toEqual({ a: ['x'], b: 3 });
  });
  it('missing paths become empty strings or undefined', () => {
    expect(resolveTemplates('a{{trigger.nope.deep}}b', scope)).toBe('ab');
    expect(resolveTemplates('{{nope}}', scope)).toBeUndefined();
  });
});
