// W24-A phase 1 sample data, replaced by the API in phase 2.
import type { FixtureVariant } from '@/features/settings/fixture-data';

/** Mirrors ScheduleRow from GET /report-schedules (apps/api/src/modules/dashboards/schedule.service.ts). */
export type ReportSchedule = {
  id: string; targetType: 'REPORT' | 'DASHBOARD' | 'JOINED_REPORT'; targetId: string; cron: string; tz: string; recipients: string[];
  format: 'CSV' | 'XLSX' | 'PDF'; isActive: boolean; lastRunAt: string | null;
};
/** POST /report-schedules body (ScheduleSchema). */
export type NewSchedule = Pick<ReportSchedule, 'targetType' | 'targetId' | 'cron' | 'tz' | 'recipients' | 'format' | 'isActive'>;

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

export const reportSchedulesFixture = (v: FixtureVariant): ReportSchedule[] => (v === 'empty' ? [] : [
  { id: 'rs-1', targetType: 'DASHBOARD', targetId: 'dash-sales', cron: '0 8 * * 1', tz: 'Africa/Lagos', recipients: ['ngozi.eze@kasuwa.test', 'sales-leads@kasuwa.test'], format: 'PDF', isActive: true, lastRunAt: ago(30) },
  { id: 'rs-2', targetType: 'DASHBOARD', targetId: 'dash-sales', cron: '30 17 * * *', tz: 'Africa/Lagos', recipients: ['finance@kasuwa.test'], format: 'XLSX', isActive: true, lastRunAt: ago(14) },
  { id: 'rs-3', targetType: 'DASHBOARD', targetId: 'dash-sales', cron: '0 9 1 * *', tz: 'Africa/Lagos', recipients: ['m.bello@kasuwa.test'], format: 'CSV', isActive: false, lastRunAt: null },
]);
