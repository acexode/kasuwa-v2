import { describe, expect, it } from 'vitest';
import { approvalProcessSchema, evaluateFilter } from '../workflows/shared';
import { canAct, decide, delegate, escalateIfDue, isLocked, recall, submitForApproval, type ApproverResolver } from './approval-engine';

const resolve: ApproverResolver = async (ref, submitter) => {
  if (ref.type === 'user') return [ref.id!];
  if (ref.type === 'manager') return [`mgr-of-${submitter}`];
  if (ref.type === 'role') return [`${ref.id}-1`, `${ref.id}-2`];
  return [`${ref.id}-q1`];
};
const now = new Date('2026-03-01T00:00:00Z');
const proc = (steps: unknown[], extra: object = {}) => approvalProcessSchema.parse({ id: 'p', object: 'opportunity', name: 'Discount', steps, ...extra });
const submit = (p: ReturnType<typeof proc>, record: Record<string, unknown> = {}) =>
  submitForApproval({ id: 'a1', process: p, recordId: 'o1', record, submitterId: 'sam', resolve, now, matches: (c, r) => evaluateFilter(c as never, r) });

describe('approvals', () => {
  it('any-mode approves on the first approval and locks while pending', async () => {
    const p = proc([{ id: 's1', approvers: [{ type: 'role', id: 'sales-mgr' }], mode: 'any' }]);
    const req = await submit(p);
    expect(isLocked(req)).toBe(true);
    await decide({ req, process: p, userId: 'sales-mgr-2', decision: 'approve', comment: 'ok', resolve, now });
    expect(req.status).toBe('APPROVED');
    expect(isLocked(req)).toBe(false);
  });

  it('all-mode needs every approver; any rejection ends it', async () => {
    const p = proc([{ id: 's1', approvers: [{ type: 'user', id: 'a' }, { type: 'user', id: 'b' }], mode: 'all' }]);
    const req = await submit(p);
    await decide({ req, process: p, userId: 'a', decision: 'approve', resolve, now });
    expect(req.status).toBe('PENDING');
    await decide({ req, process: p, userId: 'b', decision: 'approve', resolve, now });
    expect(req.status).toBe('APPROVED');
    const r2 = await submit(p);
    await decide({ req: r2, process: p, userId: 'a', decision: 'reject', comment: 'no', resolve, now });
    expect(r2.status).toBe('REJECTED');
  });

  it('serial steps expose one approver at a time; multi-step advances', async () => {
    const p = proc([
      { id: 's1', approvers: [{ type: 'user', id: 'a' }, { type: 'user', id: 'b' }], mode: 'all', order: 'serial' },
      { id: 's2', approvers: [{ type: 'manager' }] },
    ]);
    const req = await submit(p);
    expect(canAct(req, 'b')).toBe(false);
    expect(canAct(req, 'a')).toBe(true);
    await decide({ req, process: p, userId: 'a', decision: 'approve', resolve, now });
    expect(canAct(req, 'b')).toBe(true);
    await decide({ req, process: p, userId: 'b', decision: 'approve', resolve, now });
    expect(req.status).toBe('PENDING');
    expect(req.stepIndex).toBe(1);
    expect(req.approvers.map((x) => x.userId)).toEqual(['mgr-of-sam']);
    await decide({ req, process: p, userId: 'mgr-of-sam', decision: 'approve', resolve, now });
    expect(req.status).toBe('APPROVED');
  });

  it('rejects unauthorised deciders and enforces entry criteria', async () => {
    const p = proc([{ id: 's1', approvers: [{ type: 'user', id: 'a' }] }], { entryCriteria: { discount: { gt: 10 } } });
    await expect(submit(p, { discount: 5 })).rejects.toThrow(/entry criteria/);
    const req = await submit(p, { discount: 20 });
    await expect(decide({ req, process: p, userId: 'intruder', decision: 'approve', resolve, now })).rejects.toThrow();
  });

  it('delegation moves the right to act; recall cancels', async () => {
    const p = proc([{ id: 's1', approvers: [{ type: 'user', id: 'a' }] }]);
    const req = await submit(p);
    delegate(req, 'a', 'z', now);
    expect(canAct(req, 'a')).toBe(false);
    expect(canAct(req, 'z')).toBe(true);
    expect(() => recall(req, 'other', now)).toThrow();
    recall(req, 'sam', now);
    expect(req.status).toBe('CANCELLED');
  });

  it('escalates after the timeout once', async () => {
    const p = proc([{ id: 's1', approvers: [{ type: 'user', id: 'a' }], escalateAfterHours: 24, escalateTo: { type: 'user', id: 'boss' } }]);
    const req = await submit(p);
    expect(await escalateIfDue(req, p, resolve, new Date('2026-03-01T12:00:00Z'))).toBe(false);
    expect(await escalateIfDue(req, p, resolve, new Date('2026-03-02T01:00:00Z'))).toBe(true);
    expect(canAct(req, 'boss')).toBe(true);
    expect(await escalateIfDue(req, p, resolve, new Date('2026-03-05T00:00:00Z'))).toBe(false);
    await decide({ req, process: p, userId: 'boss', decision: 'approve', resolve, now });
    expect(req.status).toBe('APPROVED');
  });
});
