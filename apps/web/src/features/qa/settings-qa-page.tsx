'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EmptyState, Field, Input, Skeleton, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { Crumbs, RelayHeader, RelayPage, SideCard, relBtn, relPrimary } from '@/features/relay/relay-ui';

type QaSettings = { longSilenceSeconds: number; aiSecondOpinion: boolean; aiAvailable: boolean; defaultSilenceSeconds: number };

/** Settings → QA: when a silent call is flagged for review, and whether AI may double-check borderline compliance matches. QA managers only. */
export function SettingsQaPage() {
  const t = useTranslations('qaSettings');
  const qc = useQueryClient();
  const profile = useMyProfile();
  const allowed = profile.data?.permissionFlags.includes('QA_MANAGE') ?? false;
  const key = qk(getTenant(), 'qa', 'settings');
  const settings = useQuery({ queryKey: key, enabled: allowed, queryFn: async () => (await api.get<{ data: QaSettings }>('/qa/settings')).data });
  const [silence, setSilence] = useState('30');
  const [ai, setAi] = useState(false);

  useEffect(() => {
    const s = settings.data;
    if (!s) return;
    setSilence(String(s.longSilenceSeconds));
    setAi(s.aiSecondOpinion);
  }, [settings.data]);

  const seconds = Number(silence);
  const valid = Number.isInteger(seconds) && seconds >= 5 && seconds <= 600;
  const dirty = !!settings.data && (seconds !== settings.data.longSilenceSeconds || (settings.data.aiAvailable && ai !== settings.data.aiSecondOpinion));
  const save = useMutation({
    mutationFn: () => api.put('/qa/settings', { longSilenceSeconds: seconds, aiSecondOpinion: settings.data?.aiAvailable ? ai : (settings.data?.aiSecondOpinion ?? false) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'qa') }); notify.success(t('saved')); },
    onError: (e) => notify.error(e),
  });

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader title={t('title')} subtitle={t('hint')} />
      {profile.isPending || (allowed && !settings.data) ? <Skeleton className="h-40 w-full" /> : !allowed ? (
        <EmptyState title={t('adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('silence.title')}>
            <span className="text-[13px] leading-normal text-slate">{t('silence.hint')}</span>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-28"><Field label={t('silence.seconds')} error={valid ? undefined : t('silence.invalid')}>{(id) => <Input id={id} inputMode="numeric" value={silence} onChange={(e) => setSilence(e.target.value.replace(/\D/g, '').slice(0, 3))} />}</Field></div>
              <span className="pb-2 text-md text-slate-strong">{t('silence.default', { n: settings.data?.defaultSilenceSeconds ?? 30 })}</span>
            </div>
            <span className="text-[13px] leading-normal text-slate">{t('silence.note')}</span>
          </SideCard>
          {settings.data?.aiAvailable && (
            <SideCard title={t('ai.title')} action={<Switch aria-label={t('ai.label')} checked={ai} onCheckedChange={setAi} />}>
              <span className="text-md text-slate-strong">{t('ai.label')}</span>
              <span className="text-[13px] leading-normal text-slate">{t('ai.hint')}</span>
            </SideCard>
          )}
          <div className="flex gap-2">
            <button type="button" className={relPrimary} disabled={!valid || !dirty || save.isPending} onClick={() => save.mutate()}>{t('save')}</button>
            <button type="button" className={relBtn} disabled={!dirty} onClick={() => { setSilence(String(settings.data?.longSilenceSeconds ?? 30)); setAi(settings.data?.aiSecondOpinion ?? false); }}>{t('reset')}</button>
          </div>
        </div>
      )}
    </RelayPage>
  );
}
