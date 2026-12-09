// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { SyncRow, SyncRun } from './use-warehouse-syncs';

export const SAMPLE_SYNCS: SyncRow[] = [
  { id: 'ws-1', name: 'Finance reporting', driver: 'bigquery', targetSchema: 'kasuwa_finance', objects: ['invoice', 'payment', 'company'], intervalMinutes: 60, isActive: true, lastRunAt: '2026-12-09T06:00:00Z' },
  { id: 'ws-2', name: 'Sales warehouse', driver: 'snowflake', targetSchema: 'kasuwa_sales', objects: ['opportunity', 'person', 'lead', 'quote'], intervalMinutes: 360, isActive: false, lastRunAt: '2026-12-05T18:00:00Z' },
  { id: 'ws-3', name: 'Operations mirror', driver: 'postgres', targetSchema: 'kasuwa_ops', objects: ['ticket', 'conversation'], intervalMinutes: 1440, isActive: true, lastRunAt: null },
];

export const SAMPLE_RUNS: Record<string, SyncRun[]> = {
  'ws-1': [
    { id: 'r-1', status: 'SUCCESS', rowsExported: { invoice: 4820, payment: 5112, company: 612 }, error: null, startedAt: '2026-12-09T06:00:00Z', finishedAt: '2026-12-09T06:02:41Z' },
    { id: 'r-2', status: 'PARTIAL', rowsExported: { invoice: 4811, payment: 0, company: 612 }, error: 'payment: destination rejected the batch (quota exceeded)', startedAt: '2026-12-09T05:00:00Z', finishedAt: '2026-12-09T05:03:10Z' },
    { id: 'r-3', status: 'SUCCESS', rowsExported: { invoice: 4802, payment: 5098, company: 611 }, error: null, startedAt: '2026-12-09T04:00:00Z', finishedAt: '2026-12-09T04:02:30Z' },
  ],
  'ws-2': [{ id: 'r-4', status: 'FAILED', rowsExported: {}, error: 'Could not connect to the warehouse: Incorrect username or password was specified.', startedAt: '2026-12-05T18:00:00Z', finishedAt: '2026-12-05T18:00:04Z' }],
  'ws-3': [],
};
