import { useMutation } from '@tanstack/react-query';
import { API_BASE, getAccessToken, getTenant } from '@/lib/api';

export type AuditCsvExport = { filename: string; blob: Blob };

/**
 * GET /audit/events/export.csv (text/csv; needs AUDIT_LOGS and EXPORT_CSV, and the server logs an `export.created` audit event).
 * Takes the same query string the list uses, so the file holds what the page's filters show.
 */
export function useAuditExport() {
  return useMutation({
    mutationFn: async (query: string): Promise<AuditCsvExport> => {
      const res = await fetch(`${API_BASE}/audit/events/export.csv?${query}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
      if (!res.ok) throw new Error(res.statusText || `Export failed (${res.status})`);
      return { filename: 'audit-log.csv', blob: await res.blob() };
    },
  });
}
