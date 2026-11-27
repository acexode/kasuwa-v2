'use client';

import { useTranslations } from 'next-intl';
import { Tabs } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { CertificatesCard } from './certificates-card';
import { DndTab } from './dnd-tab';
import { EncryptionTab } from './encryption-tab';
import { HoldsTab } from './holds-tab';
import { RegistersTab } from './registers-tab';
import { RetentionTab } from './retention-tab';
import { SettingsTab } from './settings-tab';

/** Admin hub: consent settings, DND, retention, legal holds, field encryption and registers. */
export function CompliancePage() {
  const t = useTranslations('compliance');
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Tabs
        items={[
          { value: 'consent', label: t('tabs.consent'), content: <div className="pt-4"><SettingsTab /></div> },
          { value: 'dnd', label: t('tabs.dnd'), content: <div className="pt-4"><DndTab /></div> },
          { value: 'retention', label: t('tabs.retention'), content: <div className="flex flex-col gap-4 pt-4"><RetentionTab /><CertificatesCard /></div> },
          { value: 'holds', label: t('tabs.holds'), content: <div className="pt-4"><HoldsTab /></div> },
          { value: 'encryption', label: t('tabs.encryption'), content: <div className="pt-4"><EncryptionTab /></div> },
          { value: 'registers', label: t('tabs.registers'), content: <div className="pt-4"><RegistersTab /></div> },
        ]}
      />
    </div>
  );
}
