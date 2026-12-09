'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, Input } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { MonoChip } from '@/features/settings/integrations/intg-ui';
import { autoNumberExample, useAutoNumberFields, useCreateAutoNumber } from './use-auto-number';

const API_NAME = /^[a-z][a-zA-Z0-9]{0,62}$/;
/** "Job number" -> jobNumber */
const camel = (label: string) => label.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean).map((w, i) => (i === 0 ? w[0]!.toLowerCase() : w[0]!.toUpperCase()) + w.slice(1)).join('');

/** Creates a read-only text field that numbers each new record (prefix + zero-padded sequence). */
export function AutoNumberDialog({ objectId, open, onClose }: { objectId: string; open: boolean; onClose: () => void }) {
  const t = useTranslations('w24d.autoNumber');
  const existing = useAutoNumberFields(objectId);
  const create = useCreateAutoNumber(objectId);
  const [label, setLabel] = useState('');
  const [apiName, setApiName] = useState<string | null>(null);
  const [prefix, setPrefix] = useState('');
  const [padding, setPadding] = useState(4);
  const [start, setStart] = useState(1);
  const name = apiName ?? camel(label);
  const nameOk = API_NAME.test(name);
  const taken = (existing.data ?? []).some((f) => f.apiName === name);
  const valid = label.trim().length > 0 && nameOk && !taken && padding >= 0 && padding <= 12 && start >= 0 && prefix.length <= 20;
  const reset = () => { setLabel(''); setApiName(null); setPrefix(''); setPadding(4); setStart(1); };

  const save = () => create.mutate({ apiName: name, label: label.trim(), prefix, padding, start }, {
    onSuccess: (f) => { notify.success(t('created', { label: f.label })); reset(); onClose(); },
    onError: (e) => notify.error(e, t('failed')),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}
      title={t('title')}
      description={t('lead')}
      closeLabel={t('close')}
      footer={<><Button variant="ghost" onClick={() => { reset(); onClose(); }}>{t('cancel')}</Button><Button variant="primary" disabled={!valid} loading={create.isPending} onClick={save}>{t('create')}</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('label')}>{(id) => <Input id={id} value={label} placeholder={t('labelPlaceholder')} onChange={(e) => setLabel(e.target.value)} />}</Field>
        <Field label={t('apiName')} hint={t('apiNameHint')} error={name && (!nameOk ? t('apiNameInvalid') : taken ? t('apiNameTaken') : undefined)}>
          {(id) => <Input id={id} value={name} className="font-mono" onChange={(e) => setApiName(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('prefix')}>{(id) => <Input id={id} value={prefix} placeholder="JOB-" maxLength={20} onChange={(e) => setPrefix(e.target.value)} />}</Field>
          <Field label={t('digits')}>{(id) => <Input id={id} type="number" min={0} max={12} value={padding} onChange={(e) => setPadding(Number(e.target.value))} />}</Field>
          <Field label={t('startsAt')}>{(id) => <Input id={id} type="number" min={0} value={start} onChange={(e) => setStart(Number(e.target.value))} />}</Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate" aria-live="polite">
          <span>{t('preview')}</span>
          {[0, 1, 2].map((i) => <MonoChip key={i}>{autoNumberExample({ prefix, padding, start }, i)}</MonoChip>)}
        </div>
        <Banner tone="info">{t('readOnlyNote')}</Banner>
        {(existing.data ?? []).length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-divider pt-3">
            <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('existing')}</span>
            {existing.data!.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3 text-[14px]">
                <span className="truncate font-semibold">{f.label}</span>
                <MonoChip>{autoNumberExample(f.settings.autoNumber)}</MonoChip>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
