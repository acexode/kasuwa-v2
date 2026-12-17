'use client';

import { useTranslations } from 'next-intl';
import { BreadcrumbSlot, PageTitle } from '@/shell/page-chrome';
import { ChatView } from './chat-view';

/** Full-page AI chat with the thread list. */
export function AiPage() {
  const t = useTranslations('ai');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BreadcrumbSlot>
        <span className="font-medium">{t('title')}</span>
      </BreadcrumbSlot>
      <PageTitle>{t('title')}</PageTitle>
      <div className="min-h-0 flex-1">
        <ChatView showThreads />
      </div>
    </div>
  );
}
