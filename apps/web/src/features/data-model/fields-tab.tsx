'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, Input, Switch, Textarea, toast, TrashIcon, CheckIcon, MoreIcon, ViewedIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { Layout } from '@/features/layouts/types';
import { countLayoutsShowing } from './layout-usage';
import { useConfirm } from '@/shell/confirm';
import { errText, useInvalidate, type AdminField, type AdminObject } from './admin-model';
import { OptionEditor } from './option-editor';
import { OptionUsageCard } from '@/features/w24d/data-model/option-usage-card';
import { AutoNumberDialog } from '@/features/w24d/data-model/auto-number-dialog';
import { BodyRow, FilterChip, HeadRow, Pill, relBtn, SearchBox, Surface } from '@/features/relay/relay-ui';
import { KIND_TILES } from './new-field-sheet';
import { useMyProfile } from '@/features/settings/profile/use-profile';

/** Edit dialog for one field. Standard fields only allow label, description and visibility; custom fields also delete. */
const ENCRYPTABLE = ['TEXT', 'EMAILS', 'PHONES'];

/** Field-level encryption switch (W4-9). Re-writes stored values server-side, so it asks first. */
function EncryptedToggle({ field, objectApiName }: { field: AdminField; objectApiName: string }) {
  const t = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const confirm = useConfirm();
  const [on, setOn] = useState(field.settings?.encrypted === true);
  const set = useMutation({
    mutationFn: (encrypted: boolean) => api.put(`/compliance/encrypted-fields/${objectApiName}/${field.apiName}`, { encrypted }),
    onSuccess: async (_r, encrypted) => { setOn(encrypted); await invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); },
  });
  return (
    <div className="flex flex-col gap-1">
      <Switch
        checked={on} disabled={set.isPending} label={t('encrypted')}
        onCheckedChange={async (v) => { if (await confirm({ title: t('encryptedConfirm', { label: field.label }), description: t('encryptedConfirmBody'), confirmLabel: t('save'), danger: !v })) set.mutate(v); }}
      />
      <p className="text-sm text-fg-muted">{t('encryptedHint')}</p>
      {set.error ? <Banner tone="danger">{errText(set.error)}</Banner> : null}
    </div>
  );
}

export function FieldEditDialog({ field, onClose, objectApiName }: { field: AdminField; onClose: () => void; objectApiName?: string }) {
  const t = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const confirm = useConfirm();
  const [label, setLabel] = useState(field.label);
  const [description, setDescription] = useState(field.description ?? '');
  const [required, setRequired] = useState(field.isNullable === false);
  const [active, setActive] = useState(field.isActive);
  const isSelect = field.type === 'SELECT' || field.type === 'MULTI_SELECT';
  const protectedField = !!field.isSystem;

  const save = useMutation({
    mutationFn: () => api.patch(`/metadata/fields/${field.id}`, {
      label: label.trim(), description: description.trim() || null, isActive: active,
      ...(field.isCustom ? { isNullable: !required } : {}),
    }),
    onSuccess: async () => { await invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); onClose(); },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/metadata/fields/${field.id}`),
    onSuccess: async () => { await invalidate('metadata'); toast({ title: t('fieldDeleted'), variant: 'success' }); onClose(); },
  });
  const askDelete = async () => {
    if (await confirm({ title: t('deleteFieldTitle', { label: field.label }), description: t('deleteFieldBody'), confirmLabel: t('delete'), danger: true })) remove.mutate();
  };
  const err = save.error ?? remove.error;

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('editField', { label: field.label })}
      description={`${field.apiName} · ${field.type}`}
      footer={
        <>
          {field.isCustom && <Button variant="ghost" className="mr-auto text-danger" leftIcon={<TrashIcon size={14} />} onClick={() => void askDelete()}>{t('delete')}</Button>}
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!label.trim() || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {err ? <Banner tone="danger">{errText(err)}</Banner> : null}
        <Field label={t('label')}>{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} />}</Field>
        <Field label={t('description')}>{(id) => <Textarea id={id} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        {field.isCustom && <Switch checked={required} onCheckedChange={setRequired} label={t('required')} />}
        <Switch checked={active} disabled={protectedField} onCheckedChange={setActive} label={t('active')} />
        {objectApiName && ENCRYPTABLE.includes(field.type) && !protectedField && <EncryptedToggle field={field} objectApiName={objectApiName} />}
        {isSelect && field.isCustom && (
          <section aria-label={t('optionsTitle')} className="flex flex-col gap-2">
            <h3 className="text-md font-semibold">{t('optionsTitle')}</h3>
            <OptionEditor fieldId={field.id} options={field.options ?? []} isNullable={field.isNullable !== false} />
          </section>
        )}
        {isSelect && (field.options ?? []).length > 0 && <OptionUsageCard fieldId={field.id} options={field.options ?? []} />}
      </div>
    </Dialog>
  );
}

const COLS = 'minmax(0,1fr) 160px minmax(0,1.1fr) 88px 96px 72px 40px';

/** Stored type -> the tile it is created from, for the icon. */
const TILE_OF: Record<string, string> = { TEXT: 'TEXT', RICH_TEXT: 'TEXT', NUMBER: 'NUMBER', NUMERIC: 'NUMBER', RATING: 'NUMBER', CURRENCY: 'CURRENCY', DATE: 'DATE', DATE_TIME: 'DATE', SELECT: 'SELECT', MULTI_SELECT: 'SELECT', RELATION: 'RELATION', MORPH_RELATION: 'RELATION', PHONES: 'PHONES', EMAILS: 'EMAILS', BOOLEAN: 'BOOLEAN', FORMULA: 'FORMULA', FILES: 'FILES' };

type Tr = (k: string, v?: Record<string, string | number>) => string;

/** One-line description of a field's type: "Picklist · 6 options", "Lookup → Accounts", "Formula · expression". */
export function describeType(f: AdminField, allObjects: AdminObject[], t: Tr): string {
  const tile = TILE_OF[f.type];
  const base = tile ? t(`kinds.${tile}`) : f.type;
  if (f.type === 'SELECT' || f.type === 'MULTI_SELECT') return t('typeOptions', { type: base, n: f.options?.length ?? 0 });
  if (f.type === 'RELATION') return t('typeLookup', { type: base, target: allObjects.find((o) => o.apiName === f.relation?.targetObject)?.labelPlural ?? f.relation?.targetObject ?? '' });
  if (f.type === 'FORMULA') return t('typeExpr', { type: base, expr: String(f.settings?.expression ?? '') });
  const rollup = f.settings?.rollup as { op?: string } | undefined;
  if (rollup) return t('typeRollup', { op: String(rollup.op ?? '') });
  return base;
}

/** The design's field table: icon, name, API name, type, required, source and edit. System fields are folded behind "Show". */
export function FieldsTab({ object, allObjects }: { object: AdminObject; allObjects: AdminObject[] }) {
  const t = useTranslations('dataSettings.drawer');
  const o = useTranslations('dataSettings.object');
  const [editing, setEditing] = useState<string | null>(null);
  const layouts = useQuery({ queryKey: qk(getTenant(), 'layouts', 'record-page', object.id), queryFn: async () => (await api.get<{ data: Layout[] }>('/layouts', { query: { type: 'RECORD_PAGE', objectId: object.id } })).data, staleTime: 30_000 });
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [req, setReq] = useState('');
  const [showSystem, setShowSystem] = useState(false);
  const [autoNumber, setAutoNumber] = useState(false);
  const canEdit = useMyProfile().data?.permissionFlags.includes('DATA_MODEL') ?? false;
  const w = useTranslations('w24d');
  const editField = object.fields.find((x) => x.id === editing);
  const visible = object.fields.filter((x) => x.isActive || x.isCustom);
  const system = visible.filter((x) => x.isSystem);
  const rows = visible.filter((x) => (showSystem || !x.isSystem)
    && (!source || (source === 'custom') === x.isCustom)
    && (!req || (req === 'required') === (x.isNullable === false))
    && `${x.label} ${x.apiName}`.toLowerCase().includes(search.trim().toLowerCase()));
  const dash = <span className="text-text-disabled">—</span>;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={o('findField')} className="!w-[260px]" />
        <FilterChip label={o('source')} idle={o('anySource')} value={source} onChange={setSource} options={[{ value: 'custom', label: o('customOnly') }, { value: 'standard', label: o('standardOnly') }]} anyLabel={o('anySource')} prefix={false} />
        <FilterChip label={o('required')} idle={o('required')} value={req} onChange={setReq} options={[{ value: 'required', label: o('requiredOnly') }, { value: 'optional', label: o('optionalOnly') }]} anyLabel={o('anyRequired')} prefix={false} />
        {canEdit ? <button type="button" className={`${relBtn} ml-auto`} onClick={() => setAutoNumber(true)}>{w('autoNumber.open')}</button> : null}
      </div>
      <Surface>
        <div role="table" aria-label={o('fields')}>
          <HeadRow cols={COLS}><span>{o('cols.field')}</span><span>{o('cols.apiName')}</span><span>{o('cols.type')}</span><span>{o('cols.required')}</span><span>{o('cols.source')}</span><span className="text-right">{o('cols.layouts')}</span><span /></HeadRow>
          {rows.map((x) => {
            const Icon = KIND_TILES.find((k) => k.kind === TILE_OF[x.type])?.icon ?? KIND_TILES[0]!.icon;
            return (
              <BodyRow key={x.id} cols={COLS} min={52} className="relative hover:bg-surface-sunken">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-[8px] bg-surface-sunken text-slate-strong"><Icon size={14} /></span>
                  <span className={`truncate text-[14px] font-semibold ${x.isActive ? '' : 'text-slate line-through'}`}>{x.label}</span>
                </span>
                <span className="truncate font-mono text-[12px] text-slate-strong">{x.apiName}</span>
                <span className="truncate text-[13px] text-slate-strong">{describeType(x, allObjects, t as unknown as Tr)}</span>
                <span className="text-jade-text">{x.isNullable === false ? <CheckIcon size={14} aria-label={o('requiredLabel')} /> : dash}</span>
                <Pill tone={x.isCustom ? 'jade' : 'neutral'}>{x.isCustom ? o('custom') : o('standard')}</Pill>
                <span className="text-right tabular-nums text-slate-strong" title={o('layoutsHint')}>{layouts.data ? countLayoutsShowing(layouts.data, x.apiName) : dash}</span>
                <button type="button" aria-label={t('editField', { label: x.label })} title={t('editField', { label: x.label })} onClick={() => setEditing(x.id)} className="flex size-8 items-center justify-center rounded-[10px] text-slate-strong outline-none after:absolute after:inset-0 after:content-[''] hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus">
                  <MoreIcon size={16} />
                </button>
              </BodyRow>
            );
          })}
          {!rows.length ? <p className="m-0 px-5 py-8 text-center text-[13px] text-slate">{o('noFields')}</p> : null}
          {system.length > 0 ? (
            <div className="flex items-center gap-2 px-5 py-3 text-[13px] text-slate">
              <ViewedIcon size={14} aria-hidden />
              <span>{showSystem ? o('systemShown', { n: system.length }) : o('systemHidden', { n: system.length, names: system.slice(0, 3).map((f) => f.label).join(', ') })}</span>
              <button type="button" onClick={() => setShowSystem(!showSystem)} className="font-semibold text-jade-link hover:underline">{showSystem ? o('hide') : o('show')}</button>
            </div>
          ) : null}
        </div>
      </Surface>
      <AutoNumberDialog objectId={object.id} open={autoNumber} onClose={() => setAutoNumber(false)} />
      {editField && <FieldEditDialog key={editField.id} field={editField} objectApiName={object.apiName} onClose={() => setEditing(null)} />}
    </div>
  );
}
