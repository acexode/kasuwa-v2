import { useMutation } from '@tanstack/react-query';
import { notify } from '@/shell/notify';
import { useFixtureQuery, useFixtureWriter } from '@/features/settings/fixture-data';
import { reportSchedulesFixture, type NewSchedule, type ReportSchedule } from './report-schedules.fixtures';

const KEY = ['report-schedules'];

/** Phase 2: GET /report-schedules, filtered to this dashboard. Fixtures ignore the id: every dashboard shows the same sample. */
export function useReportSchedules(_dashboardId: string, enabled = true) {
  return useFixtureQuery(KEY, reportSchedulesFixture, enabled);
}

export function useReportScheduleActions() {
  const write = useFixtureWriter<ReportSchedule[]>(KEY);
  /** Phase 2: POST /report-schedules. */
  const create = useMutation({
    mutationFn: async (s: NewSchedule): Promise<ReportSchedule> => ({ ...s, id: `rs-${Date.now()}`, lastRunAt: null }),
    onSuccess: (s) => write((list) => [...list, s]),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: PATCH /report-schedules/:id { isActive }. */
  const toggle = useMutation({
    mutationFn: async (v: { id: string; isActive: boolean }) => v,
    onSuccess: (v) => write((list) => list.map((s) => (s.id === v.id ? { ...s, isActive: v.isActive } : s))),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: POST /report-schedules/:id/send (204). */
  const sendNow = useMutation({
    mutationFn: async (id: string) => id,
    onSuccess: (id) => write((list) => list.map((s) => (s.id === id ? { ...s, lastRunAt: new Date().toISOString() } : s))),
    onError: (e) => notify.error(e),
  });
  /** Phase 2: DELETE /report-schedules/:id. */
  const remove = useMutation({
    mutationFn: async (id: string) => id,
    onSuccess: (id) => write((list) => list.filter((s) => s.id !== id)),
    onError: (e) => notify.error(e),
  });
  return { create, toggle, sendNow, remove };
}
