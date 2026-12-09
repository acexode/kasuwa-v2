// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { TimelineType } from './use-timeline-types';

export const SAMPLE_TIMELINE_TYPES: TimelineType[] = [
  { name: 'note.created', label: 'Note added', icon: 'note' },
  { name: 'task.created', label: 'Task created', icon: 'task' },
  { name: 'task.completed', label: 'Task completed', icon: 'task' },
  { name: 'call.completed', label: 'Call completed', icon: 'call' },
  { name: 'call.missed', label: 'Missed call', icon: 'call' },
  { name: 'email.sent', label: 'Email sent', icon: 'email' },
  { name: 'person.updated', label: 'Contact updated', icon: 'edit' },
  { name: 'opportunity.updated', label: 'Deal updated', icon: 'edit' },
  { name: 'esign.sent', label: 'Document sent for signature', icon: 'file' },
];
