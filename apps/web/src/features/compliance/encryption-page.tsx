'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Switch, LockIcon, RetryIcon, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BodyRow, FilterChip, HeadRow, Pill, SearchBox } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '@/features/settings/chrome';
import { AttentionBar } from '@/features/settings/you-ui';
import { useConfirm } from '@/shell/confirm';
import { TableFrame } from './cp-ui';
import { useData, useDo } from './hooks';

export type FieldRow = { object: string; objectLabel: string; field: string; label: string; type: string; encrypted: boolean };

const COLS = '120px minmax(0,1fr) 200px 90px 130px 90px 56px';
const SENSITIVE = /\b(birth|dob|passport|national id|id number|tax id|tax number|tin|iban|account number|account no|bank|card|salary|licen[cs]e|ssn|social security|secret|password|pin)\b/;
/** camelCase and snake_case read as plain words, so "linkedObject" does not contain "dob". */
const words = (s: string): string => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();

/** A field "looks sensitive" by its name; phones and emails are personal data but not flagged as unprotected. */
export const looksSensitive = (r: Pick<FieldRow, 'field' | 'label'>): boolean => SENSITIVE.test(words(r.field)) || SENSITIVE.test(words(r.label));
const personal = (r: FieldRow): boolean => r.encrypted || looksSensitive(r) || r.type === 'PHONES' || r.type === 'EMAILS';
export const keyOf = (r: Pick<FieldRow, 'object' | 'field'>): string => `${r.object}.${r.field}`;

/** Encryption: the workspace key and a switch per field that could hold personal data. Changes apply together on save. */
export function EncryptionPage() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const confirm = useConfirm();
  const q = useData<FieldRow[]>('/compliance/encrypted-fields');
  const legal = useData<{ dataProcessingRegion: string | null }>('/workspace/legal').data;
  const [search, setSearch] = useState('');
  const [sens, setSens] = useState('');
  const [enc, setEnc] = useState('');
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const rows = q.data ?? [];
  const on = (r: FieldRow) => pending[keyOf(r)] ?? r.encrypted;
  const flagged = rows.filter((r) => !r.encrypted && looksSensitive(r));
  const shown = useMemo(
    () => rows.filter((r) => personal(r)
      && (!search || `${r.objectLabel} ${r.label} ${r.field}`.toLowerCase().includes(search.toLowerCase()))
      && (sens !== 'yes' || (!r.encrypted && looksSensitive(r)))
      && (enc === '' || (enc === 'yes') === r.encrypted)),
    [rows, search, sens, enc],
  );
  const changes = rows.filter((r) => keyOf(r) in pending && pending[keyOf(r)] !== r.encrypted);
  const save = useDo(
    async () => { for (const r of changes) await api.put(`/compliance/encrypted-fields/${r.object}/${r.field}`, { encrypted: pending[keyOf(r)] }); },
    { success: t('saved'), onDone: () => setPending({}) },
  );
  const toEncrypt = changes.filter((r) => pending[keyOf(r)]).length;
  const toDecrypt = changes.length - toEncrypt;
  const summary = [toEncrypt ? t('encryption.toEncrypt', { count: toEncrypt }) : null, toDecrypt ? t('encryption.toDecrypt', { count: toDecrypt }) : null].filter(Boolean).join(' · ');
  const typeLabel = (type: string) => (['TEXT', 'EMAILS', 'PHONES'].includes(type) ? t(`encryption.types.${type}`) : type);
  const flip = (r: FieldRow, v: boolean) => setPending((p) => { const rest = Object.fromEntries(Object.entries(p).filter(([k]) => k !== keyOf(r))); return v === r.encrypted ? rest : { ...rest, [keyOf(r)]: v }; });
  const onSave = async () => {
    if (await confirm({ title: t('encryption.confirmTitle', { count: changes.length }), description: tc('encryptOnBody'), confirmLabel: tc('confirm'), danger: toDecrypt > 0 })) save.mutate(undefined);
  };

  return (
    <SettingsPage wide title={t('encryption.title')} description={t('encryption.description')}>
      <section aria-label={t('encryption.key')} className="flex flex-wrap items-center gap-4 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <span aria-hidden className="inline-flex size-10 flex-none items-center justify-center rounded-nav bg-jade-tint text-jade-text"><LockIcon size={18} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[16px] font-semibold">{t('encryption.key')}</span>
          <span className="text-[13px] text-slate">{legal?.dataProcessingRegion ? t('encryption.keySub', { region: legal.dataProcessingRegion }) : t('encryption.keySubNoRegion')}</span>
        </span>
        {/* Rotating the key re-encrypts every stored value and is not built yet; the button says so rather than pretending. */}
        <span className="flex flex-col items-end gap-1">
          <button type="button" disabled className="inline-flex h-8 items-center gap-2 rounded-nav border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink outline-none disabled:opacity-50"><RetryIcon size={16} aria-hidden />{t('encryption.rotate')}</button>
          <span className="text-[12px] text-slate">{t('encryption.rotateSoon')}</span>
        </span>
      </section>
      {flagged.length > 0 ? (
        <AttentionBar icon={<WarningIcon size={16} aria-hidden />}>
          <b>{t('encryption.foundLead', { count: flagged.length })}</b> {t('encryption.foundRest')}
        </AttentionBar>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('encryption.find')} className="!w-[264px]" />
        <FilterChip label={t('encryption.looksSensitive')} value={sens} options={[{ value: 'yes', label: t('encryption.looksSensitive') }]} onChange={setSens} prefix={false} idle={t('encryption.looksSensitive')} />
        <FilterChip label={t('encryption.encrypted')} value={enc} options={[{ value: 'yes', label: t('encryption.encrypted') }, { value: 'no', label: t('encryption.notEncrypted') }]} onChange={setEnc} anyLabel={t('encryption.anyState')} prefix={false} idle={t('encryption.encrypted')} />
      </div>
      <TableFrame footer={q.data ? t('encryption.footer', { shown: shown.length, total: rows.length }) : undefined}>
        <HeadRow cols={COLS}>
          <span>{t('encryption.cols.object')}</span><span>{t('encryption.cols.field')}</span><span>{t('encryption.cols.api')}</span><span>{t('encryption.cols.type')}</span><span /><span className="text-right">{t('encryption.cols.reads')}</span><span className="text-right">{t('encryption.cols.on')}</span>
        </HeadRow>
        {q.data && shown.length === 0 ? <div className="px-5 py-6 text-[14px] text-slate">{t('encryption.empty')}</div> : null}
        {shown.map((r) => (
          <BodyRow key={keyOf(r)} cols={COLS} min={52}>
            <span className="text-slate-strong">{r.objectLabel}</span>
            <span className="truncate font-medium">{r.label}</span>
            <span className="truncate font-mono text-[12px] text-slate-strong">{r.field}</span>
            <span className="text-slate-strong">{typeLabel(r.type)}</span>
            {r.encrypted ? <Pill tone="jade" className="!rounded-tag !font-semibold">{t('encryption.encrypted')}</Pill> : looksSensitive(r) ? <Pill tone="champagne" className="!rounded-tag !font-semibold">{t('encryption.looksSensitive')}</Pill> : <span />}
            {/* Reads are logged to the audit trail but not counted per field yet. */}
            <span className="text-right text-slate-strong">—</span>
            <span className="flex justify-end"><Switch checked={on(r)} onCheckedChange={(v) => flip(r, v)} aria-label={t('encryption.switch', { label: r.label, object: r.objectLabel })} /></span>
          </BodyRow>
        ))}
      </TableFrame>
      <SaveBar dirty={changes.length > 0} saving={save.isPending} summary={summary} onSave={() => void onSave()} onDiscard={() => setPending({})} />
    </SettingsPage>
  );
}
