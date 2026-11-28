import type { WorkflowVersion } from './api';
import type { Def } from './graph';

export const toDef = (v: WorkflowVersion): Def => ({ trigger: v.trigger, steps: v.steps });
