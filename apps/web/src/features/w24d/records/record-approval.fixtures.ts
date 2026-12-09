// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { ApprovalProcessOption, RecordRun } from './use-record-approval';

export const SAMPLE_PROCESSES: ApprovalProcessOption[] = [
  { id: 'ap-1', name: 'Discount above 10 percent', steps: 2 },
  { id: 'ap-2', name: 'Contract over NGN 5 million', steps: 3 },
];

export const SAMPLE_RUNS: RecordRun[] = [
  { id: 'wr-1', workflowId: 'wf-1', workflowName: 'Welcome new account', status: 'SUCCEEDED', triggerType: 'record.created', startedAt: '2026-12-08T09:00:00Z', finishedAt: '2026-12-08T09:00:04Z', error: null },
  { id: 'wr-2', workflowId: 'wf-2', workflowName: 'Escalate deals stuck 14 days', status: 'WAITING', triggerType: 'schedule', startedAt: '2026-12-09T06:00:00Z', finishedAt: null, error: null },
  { id: 'wr-3', workflowId: 'wf-3', workflowName: 'Send payment reminder', status: 'FAILED', triggerType: 'record.updated', startedAt: '2026-12-07T15:12:00Z', finishedAt: '2026-12-07T15:12:02Z', error: 'WhatsApp template not approved for this number' },
];
