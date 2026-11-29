'use client';

import { useTranslations } from 'next-intl';
import { Banner, Card, SkeletonRows, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { SettingsPage } from '../chrome';
import { useAction, useData } from '../security/use-s1';

export type LabFlag = { key: string; label: string; description: string; enabled: boolean };

/** Workspace feature toggles. Each switch saves immediately, like Twenty's lab page. */
export function LabPage() {
  const t = useTranslations('wsettings');
  const q = useData<LabFlag[]>('/workspace/lab');
  const toggle = useAction((a: { key: string; enabled: boolean }) => api.put(`/workspace/lab/${a.key}`, { enabled: a.enabled }));
  return (
    <SettingsPage title={t('lab.title')} description={t('lab.description')}>
      <Banner tone="warning">{t('lab.warning')}</Banner>
      <Card className="divide-y divide-border p-0">
        {q.isPending && <SkeletonRows count={4} />}
        {(q.data ?? []).map((f) => (
          <div key={f.key} className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <div className="font-medium">{f.label}</div>
              <div className="text-sm text-fg-muted">{f.description}</div>
            </div>
            <Switch label={f.label} checked={f.enabled} onCheckedChange={(enabled) => toggle.mutate({ key: f.key, enabled })} />
          </div>
        ))}
        {q.data?.length === 0 ? <div className="p-4 text-fg-muted">{t('lab.none')}</div> : null}
      </Card>
    </SettingsPage>
  );
}
