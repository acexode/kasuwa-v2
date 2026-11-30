'use client';

import { AskAiIcon } from '@kasuwa/ui';
import { useTranslations } from 'next-intl';
import { cn, IconButton } from '@kasuwa/ui';
import { closeSidePanel, openSidePanel, sidePanelBack, useSidePanelStack } from '@/shell/registry/side-panels';
import { useLiveAiContext } from './context';

/** Header icon button that toggles the Ask AI panel; pressed while it is the open panel. */
export function AskAiButton({ record }: { record?: { object: string; id: string; label?: string } }) {
  const t = useTranslations('ai');
  const stack = useSidePanelStack();
  const live = useLiveAiContext();
  const open = stack[stack.length - 1]?.pageId === 'ai.chat';
  const toggle = () => {
    if (open) {
      if (stack.length > 1) sidePanelBack();
      else closeSidePanel();
      return;
    }
    openSidePanel('ai.chat', record ? { record } : { view: live.view, selection: live.selection });
  };
  return <IconButton label={t('askTooltip')} variant="secondary" aria-pressed={open} data-pressed={open || undefined} className={cn('!size-9 !rounded-[10px] border border-ring-control !bg-surface text-fg-muted', open && '!bg-surface-active')} icon={<AskAiIcon size={16} />} onClick={toggle} />;
}
