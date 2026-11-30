-- W4-7: gauge, heatmap and cohort dashboard widgets.
alter table dashboard_widget drop constraint if exists dashboard_widget_type_check;
alter table dashboard_widget add constraint dashboard_widget_type_check
  check (type in ('KPI', 'BAR', 'LINE', 'PIE', 'TABLE', 'RICH_TEXT', 'IFRAME', 'FUNNEL', 'GAUGE', 'HEATMAP', 'COHORT'));

-- Scheduled delivery also covers joined reports.
alter table report_schedule drop constraint if exists report_schedule_target_type_check;
alter table report_schedule add constraint report_schedule_target_type_check
  check (target_type in ('REPORT', 'DASHBOARD', 'JOINED_REPORT'));
