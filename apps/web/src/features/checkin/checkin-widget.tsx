'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Banner, Button, Field, Input, Skeleton, TerritoriesIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { uploadFile } from '@/features/activities/upload';
import type { WidgetProps } from '@/features/layouts/types';
import { notify } from '@/shell/notify';
import Link from 'next/link';
import { linkBtn } from '@/features/relay/detail-ui';

type CheckIn = { id: string; targetObject: string; targetId: string | null; checkedInAt: string; checkedOutAt: string | null; status: 'OPEN' | 'CLOSED'; distanceFromRecordM: number | null };
type Fix = { lat: number; lng: number; accuracy?: number };

/** One GPS fix, with a clear error for denied permission or timeout. */
export function currentFix(): Promise<Fix> {
  return new Promise((ok, fail) => {
    if (!('geolocation' in navigator)) return fail(new Error('unsupported'));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      (e) => fail(new Error(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
    );
  });
}

/** Record-page widget (custom widget name `checkin`): check in and out of an account or contact visit. */
export function CheckinWidget({ object, recordId, editing }: WidgetProps) {
  const w = useTranslations('w24d.fieldMap');
  const t = useTranslations('checkin');
  const qc = useQueryClient();
  const tenant = getTenant();
  const photo = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = useQuery({ queryKey: qk(tenant, 'check-in-open'), queryFn: async () => (await api.get<{ data: CheckIn | null }>('/check-ins/open')).data, enabled: !editing });
  const history = useQuery({ queryKey: qk(tenant, 'check-ins', object, recordId), queryFn: async () => (await api.get<{ data: CheckIn[] }>('/check-ins/history', { query: { object, id: recordId } })).data, enabled: !editing });
  const refresh = () => { void qc.invalidateQueries({ queryKey: qk(tenant, 'check-in-open') }); void qc.invalidateQueries({ queryKey: qk(tenant, 'check-ins', object, recordId) }); };
  const fix = async (): Promise<Fix | null> => {
    try {
      return await currentFix();
    } catch (e) {
      setError(t(`gps.${e instanceof Error && ['denied', 'unsupported'].includes(e.message) ? e.message : 'unavailable'}`));
      return null;
    }
  };

  const checkIn = useMutation({
    mutationFn: async () => {
      setError(null);
      const location = await fix();
      if (!location) return;
      const photoFileId = file ? (await uploadFile(file)).fileId : undefined;
      await api.post('/check-ins', { object, id: recordId, location, photoFileId, note: note || undefined });
      setNote('');
      setFile(null);
      notify.success(t('checkedIn'));
    },
    onSuccess: refresh,
    onError: (e) => notify.error(e, t('failed')),
  });
  const checkOut = useMutation({
    mutationFn: async () => {
      setError(null);
      const location = await fix();
      if (!location || !open.data) return;
      await api.post(`/check-ins/${open.data.id}/check-out`, { location });
      notify.success(t('checkedOut'));
    },
    onSuccess: refresh,
    onError: (e) => notify.error(e, t('failed')),
  });

  if (editing) return <p className="p-3 text-fg-muted">{t('title')}</p>;
  if (open.isPending) return <Skeleton className="m-3 h-16" />;
  const here = open.data && open.data.targetId === recordId;
  const elsewhere = open.data && !here;
  return (
    <section className="flex flex-col gap-3 p-3" aria-label={t('title')}>
      {error && <Banner tone="danger" title={error} />}
      {elsewhere && <Banner tone="warning" title={t('elsewhere')} />}
      {here ? (
        <div className="flex flex-col gap-2">
          <p className="text-base">{t('since', { time: new Date(open.data!.checkedInAt).toLocaleTimeString() })}{open.data!.distanceFromRecordM !== null && ` ${t('distance', { m: open.data!.distanceFromRecordM })}`}</p>
          <Button variant="primary" leftIcon={<TerritoriesIcon size={14} />} loading={checkOut.isPending} onClick={() => checkOut.mutate()}>{t('checkOut')}</Button>
        </div>
      ) : !elsewhere ? (
        <div className="flex flex-col gap-2">
          <Field label={t('note')}>{(id) => <Input id={id} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}</Field>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={photo} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={t('photo')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button variant="secondary" leftIcon={<Camera size={14} />} onClick={() => photo.current?.click()}>{file ? file.name : t('photo')}</Button>
            <Button variant="primary" leftIcon={<TerritoriesIcon size={14} />} loading={checkIn.isPending} onClick={() => checkIn.mutate()}>{t('checkIn')}</Button>
          </div>
        </div>
      ) : null}
      {!!history.data?.length && (
        <ul className="flex flex-col gap-1 border-t border-border pt-2 text-sm">
          {history.data.map((c) => (
            <li key={c.id} className="flex justify-between gap-2">
              <span>{new Date(c.checkedInAt).toLocaleString()}</span>
              <span className="text-fg-muted">{c.checkedOutAt ? t('duration', { min: Math.max(1, Math.round((Date.parse(c.checkedOutAt) - Date.parse(c.checkedInAt)) / 60000)) }) : t('open')}</span>
            </li>
          ))}
        </ul>
      )}
      <div><Link href={`/${getTenant()}/map`} className={linkBtn}>{w('open')}</Link></div>
    </section>
  );
}
