// W24-A phase 1 sample data, replaced by the API in phase 2.
// Mirrors GET /audit/events/export.csv (text/csv; header and row shape from AuditService.exportCsv).
import { useMutation } from '@tanstack/react-query';

export type AuditCsvExport = { filename: string; csv: string };

const HEAD = ['seq', 'created_at', 'category', 'type', 'actor_type', 'actor_id', 'object', 'record_id', 'ip', 'payload', 'hash'];
const SAMPLE = [
  [41, '2026-12-09T08:12:00.000Z', 'data', 'record.updated', 'user', 'u1', 'deal', 'd1', '', '{"before":{"stage":"Quote"},"after":{"stage":"Won"}}', 'a1f3'],
  [42, '2026-12-09T08:40:00.000Z', 'auth', 'auth.login', 'user', 'u2', '', '', '197.210.1.4', '{}', 'b72c'],
  [43, '2026-12-09T09:05:00.000Z', 'admin', 'role.updated', 'user', 'u1', 'role', 'r1', '', '{}', 'c90d'],
  [44, '2026-12-09T09:30:00.000Z', 'access', 'sensitive_field.viewed', 'user', 'u2', 'payment', 'p1', '', '{"field":"cardLast4"}', 'd04e'],
] as const;

const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Builds the file for the filters the page has applied (same query string the API takes). */
export function useAuditExport() {
  return useMutation({
    mutationFn: async (query: string): Promise<AuditCsvExport> => {
      const q = new URLSearchParams(query);
      const rows = SAMPLE.filter((r) => (!q.get('category') || r[2] === q.get('category')) && (!q.get('type') || r[3] === q.get('type')) && (!q.get('object') || r[6] === q.get('object')) && (!q.get('actorId') || r[5] === q.get('actorId')));
      const csv = [HEAD.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n';
      return { filename: 'audit-log.csv', csv };
    },
  });
}
