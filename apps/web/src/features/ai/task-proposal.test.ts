import { describe, expect, it } from 'vitest';
import { taskRows } from './task-proposal';

describe('taskRows', () => {
  it('reads a single create_task call', () => {
    expect(taskRows('create_task', { title: 'Call back', dueAt: '2026-11-30', target: { object: 'person', id: 'p1' } })).toEqual([{ title: 'Call back', dueAt: '2026-11-30', target: { object: 'person', id: 'p1' } }]);
  });
  it('reads a batch under tasks', () => {
    expect(taskRows('create_tasks', { tasks: [{ title: 'A' }, { title: 'B' }] })).toHaveLength(2);
  });
  it('is null for other tools and for rows without a title', () => {
    expect(taskRows('update_record', { title: 'x' })).toBeNull();
    expect(taskRows('create_tasks', { tasks: [{ nope: 1 }] })).toBeNull();
  });
});
