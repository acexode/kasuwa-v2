import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';

/** GET /report-schedules (ScheduleRow in apps/api/src/modules/dashboards/schedule.service.ts). */
export type ReportSchedule = {
  id: string; targetType: 'REPORT' | 'DASHBOARD' | 'JOINED_REPORT'; targetId: string; cron: string; tz: string; recipients: string[];
  format: 'CSV' | 'XLSX' | 'PDF'; isActive: boolean; lastRunAt: string | null;
};
/** POST /report-schedules body. */
export type NewSchedule = Pick<ReportSchedule, 'targetType' | 'targetId' | 'cron' | 'tz' | 'recipients' | 'format' | 'isActive'>;

const KEY = () => qk(getTenant(), 'report-schedules');

/** The schedules of one dashboard. */
export function useReportSchedules(dashboardId: string, enabled = true) {
  return useQuery({
    queryKey: KEY(),
    enabled,
    queryFn: async () => (await api.get<ItemResponse<ReportSchedule[]>>('/report-schedules')).data,
    select: (all) => all.filter((s) => s.targetType === 'DASHBOARD' && s.targetId === dashboardId),
  });
}

export function useReportScheduleActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY() });
  const create = useMutation({
    mutationFn: async (s: NewSchedule) => (await api.post<ItemResponse<ReportSchedule>>('/report-schedules', s)).data,
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const toggle = useMutation({
    mutationFn: async (v: { id: string; isActive: boolean }) => (await api.patch<ItemResponse<ReportSchedule>>(`/report-schedules/${v.id}`, { isActive: v.isActive })).data,
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const sendNow = useMutation({
    mutationFn: async (id: string) => { await api.post(`/report-schedules/${id}/send`); return id; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { await api.delete(`/report-schedules/${id}`); return id; },
    onSuccess: refresh,
    onError: (e) => notify.error(e),
  });
  return { create, toggle, sendNow, remove };
}
