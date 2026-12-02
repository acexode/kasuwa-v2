'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  AbTestsIcon, Button, CallIcon, CalendarIcon, CheckIcon, CloseIcon, EditIcon, EmailIcon, FileIcon, LineItemsIcon, LinkIcon,
  OpportunitiesIcon, PlusIcon, QueuesIcon, RecordPaymentIcon, Sheet, SparklesIcon, SummariseIcon, Switch, TAG_COLORS, cn, tagClass, type IconComponent,
} from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { eyebrow } from '@/features/relay/detail-ui';
import { Labelled, LabelledSelect, YouInput, fieldCls } from '@/features/settings/you-ui';
import type { Layout } from '@/features/layouts/types';
import { toInput } from '@/features/layouts/types';
import { addFieldToLayouts } from './layout-usage';
import { errText, useInvalidate, type AdminObject, type AdminOption } from './admin-model';

export type NewFieldKind = 'TEXT' | 'NUMBER' | 'CURRENCY' | 'DATE' | 'SELECT' | 'RELATION' | 'PHONES' | 'EMAILS' | 'BOOLEAN' | 'FORMULA' | 'ROLLUP' | 'FILES';

/** The twelve tiles of the design. Each maps to one stored field type (Rollup opens its own dialog). */
export const KIND_TILES: { kind: NewFieldKind; icon: IconComponent }[] = [
  { kind: 'TEXT', icon: EditIcon }, { kind: 'NUMBER', icon: SummariseIcon }, { kind: 'CURRENCY', icon: RecordPaymentIcon }, { kind: 'DATE', icon: CalendarIcon },
  { kind: 'SELECT', icon: OpportunitiesIcon }, { kind: 'RELATION', icon: LinkIcon }, { kind: 'PHONES', icon: CallIcon }, { kind: 'EMAILS', icon: EmailIcon },
  { kind: 'BOOLEAN', icon: CheckIcon }, { kind: 'FORMULA', icon: SparklesIcon }, { kind: 'ROLLUP', icon: QueuesIcon }, { kind: 'FILES', icon: FileIcon },
];

/** camelCase API name from a label: "Lost reason" -> "lostReason", accents dropped, never starts with a digit. */
export function apiNameFromLabel(label: string): string {
  const words = label.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join('');
  return /^[a-z]/.test(joined) ? joined.slice(0, 63) : joined ? `f${joined[0]!.toUpperCase()}${joined.slice(1)}`.slice(0, 63) : '';
}

type Draft = { label: string; options: string[]; target: string; expression: string; resultType: string; required: boolean };
const blank = (): Draft => ({ label: '', options: ['', ''], target: '', expression: '', resultType: 'number', required: false });

/** The request body for a new field. Picklist options are keyed UPPER_SNAKE and cycle through the tag colours. */
export function newFieldBody(kind: Exclude<NewFieldKind, 'ROLLUP'>, d: Draft, takenValues: (v: string) => string) {
  const options: AdminOption[] = d.options.map((o) => o.trim()).filter(Boolean).map((label, i) => ({ value: takenValues(label), label, color: TAG_COLORS[i % TAG_COLORS.length] }));
  return {
    apiName: apiNameFromLabel(d.label), label: d.label.trim(), type: kind, ...(d.required ? { isNullable: false } : {}),
    ...(kind === 'FORMULA' ? { settings: { expression: d.expression, resultType: d.resultType } } : {}),
    ...(kind === 'SELECT' ? { options: options.length ? options : [{ value: 'OPTION_1', label: 'Option 1' }] } : {}),
    ...(kind === 'RELATION' ? { relation: { kind: 'MANY_TO_ONE', targetObject: d.target } } : {}),
  };
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2">{children}</div>;
}

export function NewFieldSheet({ object, allObjects, open, onClose, onRollup }: { object: AdminObject; allObjects: AdminObject[]; open: boolean; onClose: () => void; onRollup: () => void }) {
  const t = useTranslations('dataSettings.drawer');
  const dm = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const [kind, setKind] = useState<NewFieldKind | null>(null);
  const [d, setD] = useState<Draft>(blank);
  const [check, setCheck] = useState<string | null>(null);
  const [onLayouts, setOnLayouts] = useState(true);
  const qc = useQueryClient();
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const apiName = apiNameFromLabel(d.label);
  const taken = object.fields.some((f) => f.apiName === apiName);
  const reset = () => { setKind(null); setD(blank()); setCheck(null); };
  const close = () => { reset(); onClose(); };

  const create = useMutation({
    mutationFn: () => {
      const used: string[] = [];
      const value = (label: string) => {
        const base = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'OPTION';
        let v = base;
        for (let n = 2; used.includes(v); n++) v = `${base}_${n}`;
        used.push(v);
        return v;
      };
      return api.post(`/metadata/objects/${object.id}/fields`, newFieldBody(kind as Exclude<NewFieldKind, 'ROLLUP'>, d, value));
    },
    onSuccess: async () => {
      let placed = true;
      if (onLayouts) {
        // The field exists now; a failed layout update must not hide that, so it is reported on its own.
        try {
          const all = (await api.get<{ data: Layout[] }>('/layouts', { query: { type: 'RECORD_PAGE', objectId: object.id } })).data;
          for (const l of addFieldToLayouts(all.filter((x) => !x.isDefault), apiName)) await api.put(`/layouts/${l.id}`, toInput(l));
          await qc.invalidateQueries({ queryKey: ['layouts'], exact: false });
        } catch { placed = false; }
      }
      await invalidate('metadata');
      notify.success(dm('saved'));
      if (!placed) notify.error(t('layoutFailed'));
      close();
    },
  });
  const validate = useMutation({
    mutationFn: () => api.post<{ data: { ok: boolean; type?: string; error?: { message: string } } }>(`/metadata/objects/${object.id}/formula/validate`, { expression: d.expression }),
    onSuccess: (r) => setCheck(r.data.ok ? `OK: ${r.data.type}` : (r.data.error?.message ?? 'Invalid')),
  });

  const chosen = kind && kind !== 'ROLLUP' ? kind : null;
  const ready = !!chosen && !!apiName && !taken && (chosen !== 'RELATION' || !!d.target) && (chosen !== 'FORMULA' || !!d.expression.trim());
  const err = create.error ? errText(create.error) : undefined;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && close()}
      title={t('title', { object: object.labelPlural })}
      subtitle={t('step', { n: kind ? 2 : 1, type: kind ? t(`kinds.${kind}`) : t('chooseType') })}
      className="!max-w-[500px]"
      closeLabel={dm('cancel')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>{dm('cancel')}</Button>
          <Button variant="primary" loading={create.isPending} disabled={!ready} onClick={() => create.mutate()}>{t('create')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 p-6">
        <Row>
          <span className={cn(eyebrow, '!font-semibold')}>{t('type')}</span>
          <div role="radiogroup" aria-label={t('type')} className="grid grid-cols-4 gap-2 max-sm:grid-cols-3">
            {KIND_TILES.map(({ kind: k, icon: Icon }) => {
              const on = k === kind;
              return (
                <button
                  key={k} type="button" role="radio" aria-checked={on}
                  onClick={() => (k === 'ROLLUP' ? (close(), onRollup()) : setKind(k))}
                  className={cn('flex flex-col items-center gap-1.5 rounded-[10px] px-1 py-3 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-jade-tint text-jade-text shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:bg-surface-sunken')}
                >
                  <Icon size={16} />
                  {t(`kinds.${k}`)}
                </button>
              );
            })}
          </div>
        </Row>
        {chosen ? (
          <>
            <Labelled label={dm('label')} hint={apiName ? <>{t('apiNameLead')} <code className="font-mono">{apiName}</code>{t('apiNameTail')}</> : t('apiNameEmpty')} error={taken ? t('apiNameTaken') : undefined}>
              {(id) => <YouInput id={id} value={d.label} onChange={(e) => set({ label: e.target.value })} autoFocus />}
            </Labelled>
            {chosen === 'SELECT' ? (
              <Row>
                <span className={cn(eyebrow, '!font-semibold')}>{t('options')}</span>
                {d.options.map((o, i) => (
                  <div key={i} className="flex h-9 items-center gap-2 rounded-[8px] bg-surface pl-2 pr-1 shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
                    <LineItemsIcon size={14} className="flex-none text-text-disabled" />
                    <span aria-hidden className={cn('size-2 flex-none rounded-full bg-current', tagClass[TAG_COLORS[i % TAG_COLORS.length]!].split(' ')[1])} />
                    <input aria-label={t('optionN', { n: i + 1 })} value={o} onChange={(e) => set({ options: d.options.map((x, j) => (j === i ? e.target.value : x)) })} className="min-w-0 flex-1 bg-transparent text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
                    <button type="button" aria-label={t('removeOption', { n: i + 1 })} onClick={() => set({ options: d.options.filter((_, j) => j !== i) })} className="flex size-7 flex-none items-center justify-center rounded-[6px] text-slate hover:bg-seg-track"><CloseIcon size={12} /></button>
                  </div>
                ))}
                <button type="button" onClick={() => set({ options: [...d.options, ''] })} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-jade-link hover:underline"><PlusIcon size={12} />{t('addOption')}</button>
              </Row>
            ) : null}
            {chosen === 'RELATION' ? (
              <LabelledSelect label={t('target')} value={d.target} onValueChange={(v) => set({ target: v })} options={allObjects.filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelPlural }))} />
            ) : null}
            {chosen === 'FORMULA' ? (
              <>
                <Labelled label={dm('formula')} hint={check ?? t('formulaHint')}>
                  {(id) => <textarea id={id} rows={3} value={d.expression} onChange={(e) => set({ expression: e.target.value })} onBlur={() => d.expression && validate.mutate()} className={cn(fieldCls, '!h-auto py-2 font-mono')} />}
                </Labelled>
                <LabelledSelect label={t('resultType')} value={d.resultType} onValueChange={(v) => set({ resultType: v })} options={['number', 'text', 'boolean', 'date', 'datetime'].map((x) => ({ value: x, label: x }))} />
                <div><Button variant="secondary" size="sm" leftIcon={<AbTestsIcon size={14} />} onClick={() => validate.mutate()}>{dm('formulaCheck')}</Button></div>
              </>
            ) : null}
            <div className="flex items-center gap-4">
              <span className="min-w-0 flex-1 text-[14px] font-medium">{t('required')}</span>
              <Switch checked={d.required} onCheckedChange={(v) => set({ required: v })} aria-label={t('required')} />
            </div>
            <div className="flex items-start gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-[14px] font-medium">{t('layout', { object: object.labelSingular })}</span>
                <span className="text-[13px] text-slate">{t('layoutHint')}</span>
              </div>
              <Switch checked={onLayouts} onCheckedChange={setOnLayouts} aria-label={t('layout', { object: object.labelSingular })} />
            </div>
            {err ? <p role="alert" className="m-0 text-[13px] text-status-critical-text">{err}</p> : null}
          </>
        ) : null}
      </div>
    </Sheet>
  );
}
