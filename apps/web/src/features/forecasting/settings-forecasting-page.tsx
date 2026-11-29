'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, EmptyState, Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { Crumbs, RelayHeader, RelayPage, SideCard } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';

type Settings = { lockWeekday: number; lockTime: string; lockWeeksBeforeEnd: number; lockTimeZone: string; reminderHours: number };

/** Settings → Forecasting: when each period locks for submissions and when reps are reminded. */
export function SettingsForecastingPage() {
  const t = useTranslations('forecasting');
  const f = useFormat();
  const qc = useQueryClient();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('REVENUE_ADMIN') ?? false;
  const settings = useQuery({ queryKey: qk(getTenant(), 'forecast', 'settings'), enabled: isAdmin, queryFn: async () => (await api.get<ItemResponse<Settings>>('/forecast/settings')).data });
  const [weekday, setWeekday] = useState('5');
  const [time, setTime] = useState('17:00');
  const [weeks, setWeeks] = useState('4');
  const [hours, setHours] = useState('48');
  useEffect(() => {
    const s = settings.data;
    if (!s) return;
    setWeekday(String(s.lockWeekday));
    setTime(s.lockTime);
    setWeeks(String(s.lockWeeksBeforeEnd));
    setHours(String(s.reminderHours));
  }, [settings.data]);
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && /^\d+$/.test(weeks) && Number(weeks) <= 52 && /^\d+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 336;
  const save = useMutation({
    // The lock time stays in the workspace's lock time zone (Lagos until changed through the API).
    mutationFn: () => api.put('/forecast/settings', { lockWeekday: Number(weekday), lockTime: time, lockWeeksBeforeEnd: Number(weeks), reminderHours: Number(hours), lockTimeZone: settings.data?.lockTimeZone ?? f.timeZone }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'forecast') }); notify.success(t('settings.saved')); },
    onError: (e) => notify.error(e),
  });
  const days = Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: new Intl.DateTimeFormat(f.locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + i))) }));

  return (
    <RelayPage>
      <Crumbs items={[t('settings.crumb'), t('settings.title')]} />
      <RelayHeader title={t('settings.title')} subtitle={t('settings.hint')} />
      {profile.isPending ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <EmptyState title={t('settings.adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('settings.lockTitle')}>
            <span className="text-[13px] leading-normal text-slate">{t('settings.explain', { weeks: Number(weeks) || 0 })}</span>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('settings.weekday')}>{(id) => <Select id={id} value={weekday} onValueChange={setWeekday} options={days} />}</Field>
              <Field label={t('settings.time')}>{(id) => <Input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
              <Field label={t('settings.weeksBefore')}>{(id) => <Input id={id} inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />}</Field>
              <Field label={t('settings.reminder')}>{(id) => <Input id={id} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} />}</Field>
              <Button variant="primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>{t('settings.save')}</Button>
            </div>
          </SideCard>
        </div>
      )}
    </RelayPage>
  );
}
