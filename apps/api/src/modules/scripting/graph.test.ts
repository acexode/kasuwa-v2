import { describe, expect, it } from 'vitest';
import { chooseBranch, pickVariant, renderTemplate, ScriptGraph, validateGraph, type ScriptGraphT } from './graph';

const good = (): ScriptGraphT =>
  ScriptGraph.parse({
    start: 'hello',
    nodes: [
      { id: 'hello', type: 'say', text: 'Hello {{contact.firstName}}, this is {{agent.name}}.', next: 'legal' },
      { id: 'legal', type: 'compliance', text: 'This call is recorded.', next: 'q1' },
      { id: 'q1', type: 'question', text: 'Interested?', variable: 'interest', answerType: 'yesno', next: 'split' },
      { id: 'split', type: 'branch', variable: 'interest', cases: [{ equals: 'yes', next: 'form' }], default: 'bye' },
      { id: 'form', type: 'form', title: 'Details', fields: [{ object: 'person', field: 'city', label: 'City' }], next: 'bye' },
      { id: 'bye', type: 'end', text: 'Thanks' },
    ],
  });

describe('validateGraph', () => {
  it('accepts a well-formed script', () => expect(validateGraph(good())).toEqual([]));

  it('flags a missing start, dangling links, duplicate ids and unreachable nodes', () => {
    const g = good();
    g.start = 'nope';
    expect(validateGraph(g).map((i) => i.message)).toContain('Start node "nope" does not exist');
    const g2 = good();
    (g2.nodes[0] as { next?: string }).next = 'ghost';
    expect(validateGraph(g2).some((i) => i.node === 'hello' && /missing node "ghost"/.test(i.message))).toBe(true);
    const g3 = good();
    g3.nodes.push({ ...g3.nodes[0]! });
    expect(validateGraph(g3).some((i) => i.message === 'Duplicate node id')).toBe(true);
    const g4 = good();
    g4.nodes.push({ id: 'orphan', type: 'say', text: 'x', next: 'bye' });
    expect(validateGraph(g4)).toContainEqual({ node: 'orphan', message: 'Unreachable from the start' });
  });

  it('requires a reachable end and next steps on non-terminal nodes', () => {
    const g = good();
    g.nodes = g.nodes.filter((n) => n.type !== 'end');
    const msgs = validateGraph(g).map((i) => i.message);
    expect(msgs).toContain('No end node is reachable');
  });

  it('rejects a choice question without options and malformed nodes at parse time', () => {
    const g = good();
    g.nodes[2] = { id: 'q1', type: 'question', text: 'Pick', variable: 'v', answerType: 'choice', required: true, next: 'split' };
    expect(validateGraph(g).some((i) => i.node === 'q1' && /needs options/.test(i.message))).toBe(true);
    expect(ScriptGraph.safeParse({ start: 'a', nodes: [{ id: 'a', type: 'unknown' }] }).success).toBe(false);
  });
});

describe('renderTemplate', () => {
  it('fills nested variables and blanks unknown ones', () => {
    expect(renderTemplate('Hi {{contact.firstName}} at {{account.name}}{{missing.x}}!', { contact: { firstName: 'Ada' }, account: { name: 'Acme' } })).toBe('Hi Ada at Acme!');
    expect(renderTemplate('{{ a }}', { a: 0 })).toBe('0');
  });
});

describe('chooseBranch', () => {
  const node = (cases: object[], def?: string) => ({ id: 'b', type: 'branch' as const, variable: 'x', cases: cases as never, default: def });
  it('matches equals, in, contains and numeric comparisons case-insensitively; first match wins', () => {
    expect(chooseBranch(node([{ equals: 'YES', next: 'a' }, { equals: 'yes', next: 'b' }]), { x: 'yes' })).toBe('a');
    expect(chooseBranch(node([{ in: ['lagos', 'abuja'], next: 'a' }]), { x: 'Abuja' })).toBe('a');
    expect(chooseBranch(node([{ contains: 'fraud', next: 'a' }]), { x: 'Possible FRAUD case' })).toBe('a');
    expect(chooseBranch(node([{ gt: 50, next: 'a' }, { lt: 10, next: 'b' }]), { x: '5' })).toBe('b');
    expect(chooseBranch(node([{ gt: 50, next: 'a' }]), { x: '' }, )).toBeUndefined();
  });
  it('falls back to the default and reads dotted variables', () => {
    expect(chooseBranch(node([{ equals: 'q', next: 'a' }], 'dflt'), { x: 'z' })).toBe('dflt');
    expect(chooseBranch({ ...node([{ equals: 'ng', next: 'a' }]), variable: 'account.country' }, { account: { country: 'NG' } })).toBe('a');
  });
});

describe('pickVariant', () => {
  const vs = [{ id: 'A', weight: 50 }, { id: 'B', weight: 50 }];
  it('is stable for a seed and splits roughly by weight', () => {
    expect(pickVariant(vs, 'call-1')).toBe(pickVariant(vs, 'call-1'));
    const n = 2000;
    const bs = Array.from({ length: n }, (_, i) => pickVariant(vs, `call-${i}`)!.id).filter((id) => id === 'B').length;
    expect(bs).toBeGreaterThan(n * 0.42);
    expect(bs).toBeLessThan(n * 0.58);
  });
  it('never picks a zero-weight variant while another is live, and handles empty input', () => {
    for (let i = 0; i < 50; i++) expect(pickVariant([{ id: 'A', weight: 0 }, { id: 'B', weight: 10 }], `s${i}`)!.id).toBe('B');
    expect(pickVariant([], 's')).toBeUndefined();
  });
});
