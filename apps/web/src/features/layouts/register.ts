import { CommentsWidget } from '@/features/activities/comments-widget';
import { FilesWidget } from '@/features/activities/files-widget';
import { NotesWidget } from '@/features/activities/notes-widget';
import { TasksWidget } from '@/features/activities/tasks-widget';
import { TimelineWidget } from '@/features/activities/timeline-widget';
import { CalendarWidget } from '@/features/calendar/calendar-page';
import { ChartWidget } from '@/features/dashboards/record-chart-widget';
import { EmailWidget } from '@/features/email/email-widget';
import { FrontComponentWidget } from '@/features/front-components/custom-widget';
import { FieldsWidget, FieldWidget } from '@/features/record-page/field-widgets';
import { RelatedTableWidget } from '@/features/record-page/related-table-widget';
import { WorkflowRunsWidget } from '@/features/workflows/record-runs-widget';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import { IframeWidget, RichTextWidget } from './simple-widgets';
import { FRONT_COMPONENT_WIDGET, registerCustomWidget, registerWidget } from './widget-registry';

// Built-in widget types. Other streams register theirs with registerWidget() (see widget-registry.ts).
registerWidget('FIELDS', FieldsWidget, { label: 'Fields', icon: 'list', configKeys: [] });
registerWidget('FIELD', FieldWidget, { label: 'Field', icon: 'type' });
registerWidget('RICH_TEXT', RichTextWidget, { label: 'Rich text', icon: 'text' });
registerWidget('TIMELINE', TimelineWidget, { label: 'Timeline', icon: 'history' });
registerWidget('TASKS', TasksWidget, { label: 'Tasks', icon: 'check-square' });
registerWidget('NOTES', NotesWidget, { label: 'Notes', icon: 'sticky-note' });
registerWidget('FILES', FilesWidget, { label: 'Files', icon: 'paperclip' });
registerWidget('IFRAME', IframeWidget, { label: 'Embed', icon: 'globe' });
registerWidget('EMAILS', EmailWidget, { label: 'Emails', icon: 'mail' });
registerWidget('CALENDAR', CalendarWidget, { label: 'Calendar', icon: 'calendar' });
registerWidget('WORKFLOW_RUNS', WorkflowRunsWidget, { label: 'Workflow runs', icon: 'zap', configKeys: ['workflowId'] });
registerWidget('RELATED_TABLE', RelatedTableWidget, { label: 'Related records', icon: 'list', configKeys: ['object', 'relationField', 'columns'] });
registerWidget('CHART', ChartWidget, { label: 'Chart', icon: 'chart', configKeys: ['kind', 'object', 'relationField', 'groupBy', 'op', 'field'] });
registerCustomWidget('comments', CommentsWidget);
// CUSTOM widgets that name an installed app's front component (config.installationId + config.componentId).
registerCustomWidget(FRONT_COMPONENT_WIDGET, FrontComponentWidget);

registerSidePanelPage<{ widgetId: string }>({
  id: 'layouts.widget-config',
  title: 'Configure widget',
  load: () => import('./widget-config-panel'),
});
