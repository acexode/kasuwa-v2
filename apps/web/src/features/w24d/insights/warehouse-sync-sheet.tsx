'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Sheet, Textarea } from '@kasuwa/ui';
import { btnPrimary32 } from '@/features/channels/ch-ui';
import { relChip, relChipOn, relRowBtn } from '@/features/relay/relay-ui';
import { Labelled, LabelledSelect, YouInput } from '@/features/settings/you-ui';
import { notify } from '@/shell/notify';
import { useCreateSync, type CreateSyncInput, type WarehouseDriver } from './use-warehouse-syncs';

/** Per driver: the connection fields the API requires (apps/api insights/warehouse.drivers.ts). `secret` fields are never echoed back. */
const CONFIG: Record<WarehouseDriver, { key: string; secret?: boolean; long?: boolean }[]> = {
  postgres: [{ key: 'connectionString', secret: true }],
  bigquery: [{ key: 'projectId' }, { key: 'dataset' }, { key: 'credentialsJson', secret: true, long: true }],
  snowflake: [{ key: 'account' }, { key: 'user' }, { key: 'password', secret: true }, { key: 'warehouse' }, { key: 'database' }],
};
const OBJECTS = ['company', 'person', 'lead', 'opportunity', 'quote', 'invoice', 'payment', 'ticket', 'conversation'];
const INTERVALS = [60, 360, 1440, 10080];

export function WarehouseSyncSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.warehouse.sheet');
  const create = useCreateSync();
  const [name, setName] = useState('');
  const [driver, setDriver] = useState<WarehouseDriver>('bigquery');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [objects, setObjects] = useState<string[]>([]);
  const [interval, setIntervalMin] = useState(1440);
  const [schema, setSchema] = useState('kasuwa');
  const complete = name.trim() && objects.length > 0 && CONFIG[driver].every((f) => (config[f.key] ?? '').trim());
  const reset = () => { setName(''); setConfig({}); setObjects([]); setIntervalMin(1440); setSchema('kasuwa'); };
  const save = () => {
    const input: CreateSyncInput = { name: name.trim(), driver, config: Object.fromEntries(CONFIG[driver].map((f) => [f.key, (config[f.key] ?? '').trim()])), targetSchema: schema.trim() || undefined, objects, intervalMinutes: interval };
    create.mutate(input, { onSuccess: () => { notify.success(t('created', { name: input.name })); reset(); onClose(); }, onError: (e) => notify.error(e, t('failed')) });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }} title={t('title')} subtitle={t('lead')} closeLabel={t('close')} className="!max-w-[520px]"
      footer={<><button type="button" className={relRowBtn} onClick={() => { reset(); onClose(); }}>{t('cancel')}</button><button type="button" className={`${btnPrimary32} !h-9`} disabled={!complete || create.isPending} onClick={save}>{t('create')}</button></>}>
      <div className="flex flex-col gap-5 overflow-y-auto p-6">
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={name} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <LabelledSelect label={t('driver')} value={driver} onValueChange={(v) => { setDriver(v as WarehouseDriver); setConfig({}); }} options={(['bigquery', 'snowflake', 'postgres'] as const).map((d) => ({ value: d, label: t(`drivers.${d}`) }))} />
        {CONFIG[driver].map((f) => (
          <Labelled key={f.key} label={t(`config.${f.key}`)} hint={f.secret ? t('secretHint') : undefined}>
            {(id) => f.long
              ? <Textarea id={id} rows={4} className="font-mono !rounded-nav !bg-surface !px-3 !text-[14px]" value={config[f.key] ?? ''} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} />
              : <YouInput id={id} className="font-mono" type={f.secret ? 'password' : 'text'} autoComplete="off" value={config[f.key] ?? ''} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} />}
          </Labelled>
        ))}
        <Labelled label={t('schema')} hint={t('schemaHint')}>{(id) => <YouInput id={id} className="font-mono" value={schema} onChange={(e) => setSchema(e.target.value)} />}</Labelled>
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-1 text-[13px] font-medium">{t('objects')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {OBJECTS.map((o) => <button key={o} type="button" aria-pressed={objects.includes(o)} className={objects.includes(o) ? relChipOn : relChip} onClick={() => setObjects(objects.includes(o) ? objects.filter((x) => x !== o) : [...objects, o])}>{o}</button>)}
          </div>
        </fieldset>
        <LabelledSelect label={t('every')} value={String(interval)} onValueChange={(v) => setIntervalMin(Number(v))} options={INTERVALS.map((m) => ({ value: String(m), label: t(`intervals.${m}`) }))} />
      </div>
    </Sheet>
  );
}
