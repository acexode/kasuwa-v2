import type { Prefs } from './preferences';

/** Link a "Click to call" choice resolves to, or null when the call goes through the connected softphone. Pure, for tests. */
export function callHref(mode: Prefs['clickToCall'], number: string): string | null {
  const dial = number.replace(/[^\d+]/g, '');
  if (mode === 'device') return `tel:${dial}`;
  if (mode === 'whatsapp') return `https://wa.me/${dial.replace(/^\+/, '')}`;
  return null;
}

/** Where a "Start page" choice lands, relative to the tenant. Home is the tenant root. Pure, for tests. */
export function startPagePath(page: Prefs['startPage']): string {
  switch (page) {
    case 'deals': return '/objects/opportunity';
    case 'inbox': return '/inbox';
    case 'contacts': return '/objects/person';
    case 'tasks': return '/tasks';
    default: return '';
  }
}

/** Inbox tab a "Default inbox view" choice starts on. */
export const inboxTabFor = (v: Prefs['inboxView']): 'mine' | 'all' | 'unassigned' => (v === 'assigned' ? 'mine' : v);

/** Picks the saved view to open when the URL names none: deals follow the board/list choice, everything else the first view. */
export function pickDefaultView<V extends { id: string; type: string }>(views: V[], object: string, dealsView: Prefs['dealsView']): V | undefined {
  if (object === 'opportunity') {
    const wanted = dealsView === 'board' ? 'KANBAN' : 'TABLE';
    const match = views.find((v) => v.type === wanted);
    if (match) return match;
  }
  return views[0];
}

/** Resolves how a record click should open. A modifier click (or middle click) opens a new tab when the user allows it. Pure, for tests. */
export function openIntent(opts: { mode: Prefs['openRecordsIn']; newTabOnModClick: boolean; modifier: boolean }): 'tab' | 'panel' | 'page' | 'split' {
  if (opts.modifier && opts.newTabOnModClick) return 'tab';
  return opts.mode;
}
