import type { TabInput } from './layout.types';

/** Default record-page tabs seeded for every standard object. */
export function defaultRecordPageTabs(): TabInput[] {
  return [
    {
      title: 'Home',
      icon: 'home',
      layoutMode: 'vertical',
      position: 0,
      widgets: [
        { type: 'FIELDS', title: 'Fields', config: {}, grid: { x: 0, y: 0, w: 12, h: 10 }, position: 0 },
        { type: 'RELATED_TABLE', title: 'Related', config: {}, grid: { x: 0, y: 10, w: 12, h: 8 }, position: 1 },
      ],
    },
    {
      title: 'Timeline',
      icon: 'history',
      layoutMode: 'vertical',
      position: 1,
      widgets: [{ type: 'TIMELINE', title: 'Timeline', config: {}, grid: { x: 0, y: 0, w: 12, h: 12 }, position: 0 }],
    },
    {
      title: 'Tasks',
      icon: 'check-square',
      layoutMode: 'vertical',
      position: 2,
      widgets: [{ type: 'TASKS', title: 'Tasks', config: {}, grid: { x: 0, y: 0, w: 12, h: 12 }, position: 0 }],
    },
    {
      title: 'Notes',
      icon: 'sticky-note',
      layoutMode: 'vertical',
      position: 3,
      widgets: [{ type: 'NOTES', title: 'Notes', config: {}, grid: { x: 0, y: 0, w: 12, h: 12 }, position: 0 }],
    },
    {
      title: 'Files',
      icon: 'paperclip',
      layoutMode: 'vertical',
      position: 4,
      widgets: [{ type: 'FILES', title: 'Files', config: {}, grid: { x: 0, y: 0, w: 12, h: 12 }, position: 0 }],
    },
  ];
}
