import { CommentsWidget } from '@/features/activities/comments-widget';
import { FilesWidget } from '@/features/activities/files-widget';
import { NotesWidget } from '@/features/activities/notes-widget';
import { TasksWidget } from '@/features/activities/tasks-widget';
import { TimelineWidget } from '@/features/activities/timeline-widget';
import { FieldsWidget, FieldWidget } from '@/features/record-page/field-widgets';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import { IframeWidget, RichTextWidget } from './simple-widgets';
import { registerCustomWidget, registerWidget } from './widget-registry';

// Built-in widget types. Other streams register theirs with registerWidget() (see widget-registry.ts).
registerWidget('FIELDS', FieldsWidget, { label: 'Fields', icon: 'list', configKeys: [] });
registerWidget('FIELD', FieldWidget, { label: 'Field', icon: 'type' });
registerWidget('RICH_TEXT', RichTextWidget, { label: 'Rich text', icon: 'text' });
registerWidget('TIMELINE', TimelineWidget, { label: 'Timeline', icon: 'history' });
registerWidget('TASKS', TasksWidget, { label: 'Tasks', icon: 'check-square' });
registerWidget('NOTES', NotesWidget, { label: 'Notes', icon: 'sticky-note' });
registerWidget('FILES', FilesWidget, { label: 'Files', icon: 'paperclip' });
registerWidget('IFRAME', IframeWidget, { label: 'Embed', icon: 'globe' });
registerCustomWidget('comments', CommentsWidget);

registerSidePanelPage<{ widgetId: string }>({
  id: 'layouts.widget-config',
  title: 'Configure widget',
  load: () => import('./widget-config-panel'),
});
