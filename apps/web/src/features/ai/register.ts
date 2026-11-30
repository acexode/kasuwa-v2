import { Sparkles, WandSparkles } from 'lucide-react';
import { registerCommand } from '@/shell/registry/commands';
import { registerNavItem } from '@/shell/registry/nav';
import { registerSidePanelPage } from '@/shell/registry/side-panels';
import type { ChatViewProps } from './chat-view';
import { getAiContext } from './context';
import type { SummaryPanelProps } from './summary-panel';
import { isLabOn } from '@/features/settings/lab/use-lab-flag';

/** Reads `/<tenant>/objects/<object>/<id>` from the address bar: the record page the user is looking at. */
export function currentRecord(pathname: string = typeof window === 'undefined' ? '' : window.location.pathname): { object: string; id: string } | null {
  const m = /\/objects\/([^/]+)\/([0-9a-f-]{36})(?:\/|$)/i.exec(pathname);
  return m ? { object: m[1] as string, id: m[2] as string } : null;
}

registerSidePanelPage<ChatViewProps>({
  id: 'ai.chat',
  title: 'Ask AI',
  load: () => import('./ai-panel'),
  fullPage: (_p, tenant) => `/${tenant}/ai`,
});

registerSidePanelPage<SummaryPanelProps>({
  id: 'ai.summary',
  title: 'Summary',
  load: () => import('./summary-panel'),
});

registerNavItem({ id: 'ai', label: 'Ask AI', icon: 'ai-assistant', href: (t) => `/${t}/ai`, section: 'main', order: 30 });

registerCommand({
  id: 'ai.ask',
  label: 'Ask AI',
  group: 'AI',
  scope: 'global',
  icon: Sparkles,
  keywords: ['assistant', 'chat', 'copilot'],
  shortcut: 'g a',
  when: () => isLabOn('command-menu-ask-ai'),
  run: ({ close, openSidePanel }) => {
    close();
    const rec = currentRecord();
    const live = getAiContext();
    openSidePanel('ai.chat', rec ? { record: rec } : { view: live.view, selection: live.selection });
  },
});

registerCommand({
  id: 'ai.summarise',
  label: 'Summarise this record',
  group: 'AI',
  scope: 'global',
  icon: WandSparkles,
  keywords: ['summary', 'tldr'],
  when: () => currentRecord() !== null && isLabOn('ai-record-summaries'),
  run: ({ close, openSidePanel }) => {
    close();
    const rec = currentRecord();
    if (rec) openSidePanel('ai.summary', rec);
  },
});
