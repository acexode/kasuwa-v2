'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Field, Select, Skeleton } from '@kasuwa/ui';
import { useAdminObjects } from '@/features/data-model/objects-admin-page';
import { TranslationsTab } from '@/features/data-model/translations-tab';
import { SettingsPage } from '../chrome';

/** Workspace-wide entry to label translations: pick an object, translate its labels, fields and options per locale. */
export function TranslationsPage() {
  const t = useTranslations('wsettings.translations');
  const objects = useAdminObjects();
  const [pick, setPick] = useState('');
  const list = objects.data ?? [];
  const object = list.find((o) => o.id === pick) ?? list[0];
  return (
    <SettingsPage title={t('title')} description={t('description')}>
      {objects.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      {objects.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      {object ? (
        <>
          <Field label={t('object')} className="w-72">
            {(id) => <Select id={id} value={object.id} options={list.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={setPick} />}
          </Field>
          <TranslationsTab key={object.id} object={object} />
        </>
      ) : null}
    </SettingsPage>
  );
}
