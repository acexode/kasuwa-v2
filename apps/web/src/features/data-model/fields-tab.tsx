'use client';

import { useMutation } from '@tanstack/react-query';
import { Sigma } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Dialog, Field, IconButton, Input, Select, Switch, Tag, Textarea, toast, EditIcon, TrashIcon, CheckIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { errText, optionsFromLines, useInvalidate, type AdminField, type AdminObject } from './admin-model';
import { OptionEditor } from './option-editor';
import { RollupDialog } from './rollup-dialog';

export const FIELD_TYPES = ['TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'MULTI_SELECT', 'RATING', 'CURRENCY', 'RELATION', 'FORMULA'];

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
      </div>
    </Dialog>
  );
}

/** Field list with edit/delete, rollups and the add-field form. */
export function FieldsTab({ object, allObjects }: { object: AdminObject; allObjects: AdminObject[] }) {
  const t = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const [f, setF] = useState({ apiName: '', label: '', type: 'TEXT', expression: '', resultType: 'number', options: '', target: '' });
  const [check, setCheck] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [rollup, setRollup] = useState(false);
  const editField = object.fields.find((x) => x.id === editing);
  const body = () => ({
    apiName: f.apiName, label: f.label, type: f.type,
    ...(f.type === 'FORMULA' ? { settings: { expression: f.expression, resultType: f.resultType } } : {}),
    ...(f.type === 'SELECT' || f.type === 'MULTI_SELECT' ? { options: f.options.trim() ? optionsFromLines(f.options) : [{ value: 'OPTION_1', label: 'Option 1' }] } : {}),
    ...(f.type === 'RELATION' ? { relation: { kind: 'MANY_TO_ONE', targetObject: f.target } } : {}),
  });
  const add = useMutation({
    mutationFn: () => api.post(`/metadata/objects/${object.id}/fields`, body()),
    onSuccess: () => { void invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); setF({ ...f, apiName: '', label: '', expression: '', options: '' }); },
  });
  // Live validation of the formula against this object.
  const validate = useMutation({
    mutationFn: () => api.post<{ data: { ok: boolean; type?: string; error?: { message: string } } }>(`/metadata/objects/${object.id}/formula/validate`, { expression: f.expression }),
    onSuccess: (r) => setCheck(r.data.ok ? `OK: ${r.data.type}` : (r.data.error?.message ?? 'Invalid')),
  });
  const ready = f.apiName && f.label && (f.type !== 'RELATION' || f.target);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button variant="secondary" size="sm" leftIcon={<Sigma size={14} />} onClick={() => setRollup(true)}>{t('rollup.add')}</Button>
      </div>
      <div role="table" aria-label={t('fields')} className="border-t border-ring">
        <div role="row" className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1fr)_90px_40px] items-center gap-2 border-b border-ring bg-field px-4 py-2.5 text-xs font-medium tracking-[0.06em] text-slate max-md:hidden">
          <span>{t('col.label')}</span><span>{t('col.apiName')}</span><span>{t('col.type')}</span><span>{t('col.required')}</span><span />
        </div>
        {object.fields.filter((x) => x.isActive || x.isCustom).map((x) => (
          <div key={x.id} role="row" className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,1fr)_90px_40px] items-center gap-2 border-b border-divider px-4 py-2.5 text-sm hover:bg-seg-track max-md:grid-cols-[minmax(0,1fr)_40px]">
            <span className={`truncate font-semibold ${x.isActive ? '' : 'text-fg-subtle line-through'}`}>{x.label}</span>
            <span className="truncate font-mono text-xs text-slate-strong max-md:hidden">{x.apiName}</span>
            <span className="text-slate-strong max-md:hidden"><Tag color={x.type === 'FORMULA' ? 'teal' : 'gray'}>{x.type}</Tag></span>
            <span className="text-jade-text max-md:hidden">{x.isNullable === false ? <CheckIcon size={14} aria-label={t('required')} /> : <span className="text-text-disabled">—</span>}</span>
            <IconButton size="sm" variant="ghost" label={t('editField', { label: x.label })} icon={<EditIcon size={14} />} onClick={() => setEditing(x.id)} />
          </div>
        ))}
      </div>
      <Card id="add-field" className="flex flex-col gap-3">
        <h3 className="font-medium">{t('addField')}</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('apiName')}>{(id) => <Input id={id} value={f.apiName} onChange={(e) => setF({ ...f, apiName: e.target.value })} />}</Field>
          <Field label={t('label')}>{(id) => <Input id={id} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />}</Field>
          <Field label={t('fieldType')}>{(id) => <Select id={id} value={f.type} onValueChange={(v) => setF({ ...f, type: v })} options={FIELD_TYPES.map((x) => ({ value: x, label: x }))} />}</Field>
        </div>
        {f.type === 'FORMULA' ? (
          <div className="flex flex-col gap-2">
            <Field label={t('formula')} hint={check ?? undefined}>{(id) => <Textarea id={id} value={f.expression} onChange={(e) => setF({ ...f, expression: e.target.value })} onBlur={() => f.expression && validate.mutate()} />}</Field>
            <Select value={f.resultType} onValueChange={(v) => setF({ ...f, resultType: v })} options={['number', 'text', 'boolean', 'date', 'datetime'].map((x) => ({ value: x, label: x }))} />
            <div><Button variant="secondary" onClick={() => validate.mutate()}>{t('formulaCheck')}</Button></div>
          </div>
        ) : null}
        {f.type === 'SELECT' || f.type === 'MULTI_SELECT' ? (
          <Field label={t('optionLines')} hint={t('optionLinesHint')}>{(id) => <Textarea id={id} rows={3} value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} />}</Field>
        ) : null}
        {f.type === 'RELATION' ? (
          <Field label={t('relationTarget')}>{(id) => <Select id={id} value={f.target || undefined} placeholder={t('chooseObject')} onValueChange={(v) => setF({ ...f, target: v })} options={allObjects.filter((o) => o.isActive).map((o) => ({ value: o.apiName, label: o.labelSingular }))} />}</Field>
        ) : null}
        {add.error ? <Banner tone="danger">{errText(add.error)}</Banner> : null}
        <div><Button variant="primary" disabled={!ready || add.isPending} onClick={() => add.mutate()}>{t('addField')}</Button></div>
      </Card>
      {editField && <FieldEditDialog key={editField.id} field={editField} objectApiName={object.apiName} onClose={() => setEditing(null)} />}
      {rollup && <RollupDialog object={object} allObjects={allObjects} onClose={() => setRollup(false)} />}
    </div>
  );
}
