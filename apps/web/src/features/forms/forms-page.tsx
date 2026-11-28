'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FormField } from '@kasuwa/shared';
import { FORM_FIELD_TYPES } from '@kasuwa/shared/marketing-light';
import { Button, Card, Checkbox, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { MarketingFrame } from '@/features/marketing/chrome';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';

type Audience = 'lead' | 'contact' | 'lead_and_contact';
type Notice = { lawfulBasis: string; version?: string; text?: string };
type Form = { id: string; name: string; slug: string; status: string; target: string; fields: FormField[]; settings: { successMessage?: string; redirectUrl?: string; eventId?: string; captcha?: { provider: string }; audience?: Audience; privacyNotice?: Notice }; submitCount: number };
const AUDIENCES: Audience[] = ['lead', 'contact', 'lead_and_contact'];
const BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;
/** A form saved before audiences existed keeps what its target did: contact forms make contacts, the rest leads. */
export const audienceOf = (f: Pick<Form, 'target' | 'settings'>): Audience => f.settings?.audience ?? (f.target === 'contact' ? 'contact' : 'lead');
type Submission = { id: string; data: Record<string, unknown>; utm: Record<string, string>; createdAt: string };
const MAPS = ['firstName', 'lastName', 'fullName', 'email', 'phone', 'company', 'jobTitle', 'city', 'custom'] as const;

export const slugify = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const keyOf = (label: string, taken: string[]): string => {
  const base = label.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ?? '').toUpperCase()).replace(/^[^A-Za-z]+/, '') || 'field';
  const k = base.charAt(0).toLowerCase() + base.slice(1);
  let n = 1;
  let out = k.slice(0, 36);
  while (taken.includes(out)) out = `${k.slice(0, 34)}${++n}`;
  return out;
};

function FieldRow({ f, onChange, onRemove }: { f: FormField; onChange: (f: FormField) => void; onRemove: () => void }) {
  const t = useTranslations('forms');
  return (
    <div className="flex flex-wrap items-end gap-2 rounded border border-border p-2">
      <Field label={t('fieldLabel')}>{(id) => <Input id={id} value={f.label} onChange={(e) => onChange({ ...f, label: e.target.value })} className="w-44" />}</Field>
      <Field label={t('fieldType')}>{(id) => <Select id={id} value={f.type} onValueChange={(type) => onChange({ ...f, type: type as FormField['type'], consent: type === 'consent' ? (f.consent ?? { channel: 'email', purpose: 'marketing' }) : undefined })} options={FORM_FIELD_TYPES.map((x) => ({ value: x, label: t(`type.${x}`) }))} />}</Field>
      {f.type !== 'consent' && f.type !== 'checkbox' && f.type !== 'hidden' && <Field label={t('mapTo')}>{(id) => <Select id={id} value={f.mapTo} onValueChange={(mapTo) => onChange({ ...f, mapTo })} options={MAPS.map((m) => ({ value: m, label: t(`map.${m}`) }))} />}</Field>}
      {f.type === 'consent' && (
        <>
          <Field label={t('consentChannel')}>{(id) => <Select id={id} value={f.consent?.channel ?? 'email'} onValueChange={(channel) => onChange({ ...f, consent: { channel: channel as 'email' | 'whatsapp' | 'sms', purpose: f.consent?.purpose ?? 'marketing' } })} options={['email', 'whatsapp', 'sms'].map((c) => ({ value: c, label: t(`channel.${c}`) }))} />}</Field>
        </>
      )}
      {f.type === 'select' && <Field label={t('options')} hint={t('optionsHint')}>{(id) => <Input id={id} value={(f.options ?? []).join(', ')} onChange={(e) => onChange({ ...f, options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} className="w-48" />}</Field>}
      <Checkbox checked={f.required} onCheckedChange={(c) => onChange({ ...f, required: c === true })} label={t('required')} />
      <Button size="sm" variant="ghost" onClick={onRemove}>{t('removeField')}</Button>
    </div>
  );
}

const typeLabel = (f: FormField) => f.type.charAt(0).toUpperCase() + f.type.slice(1);

/** One form field as it will look on the page: label, a quiet input and the consent wording. */
function PreviewField({ f }: { f: FormField }) {
  if (f.type === 'consent' || f.type === 'checkbox') {
    return (
      <div className="flex items-start gap-3 text-[14px] leading-normal"><span aria-hidden className="mt-0.5 size-[18px] flex-none rounded-[4px] bg-surface shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]" /><span>{f.label}{f.required && <span className="text-champagne-text"> *</span>}</span></div>
    );
  }
  if (f.type === 'hidden') return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[14px] font-medium">{f.label}{f.required && <span className="text-champagne-text"> *</span>}</span>
      <span className="flex h-10 items-center rounded-[8px] px-3 text-[14px] text-text-disabled shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{f.type === 'select' ? (f.options?.[0] ?? '') : ''}</span>
    </div>
  );
}

/** Fields list, live preview and the selected field's settings, side by side. */
function FormPanes({ fields, setFields, name, workspace, onAdd }: { fields: FormField[]; setFields: (f: FormField[]) => void; name: string; workspace: string; onAdd: (type: FormField['type'], label: string, mapTo?: string) => void }) {
  const t = useTranslations('forms');
  const [sel, setSel] = useState<number | null>(null);
  const [mobile, setMobile] = useState(false);
  const cur = sel !== null ? fields[sel] : undefined;
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= fields.length) return; const n = [...fields]; [n[i], n[j]] = [n[j]!, n[i]!]; setFields(n); setSel(j); };
  return (
    <div className="grid grid-cols-[300px_minmax(0,1fr)_320px] overflow-hidden rounded-[12px] shadow-[0_0_0_1px_var(--k-ring)] max-lg:grid-cols-1">
      <div className="border-r border-ring max-lg:border-r-0 max-lg:border-b">
        <div className="px-4 pt-4 pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('fieldsHead', { count: fields.length }).toUpperCase()}</div>
        {fields.map((f, i) => (
          <div key={f.key} className={`flex items-center gap-2 border-b border-divider pr-2 ${sel === i ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : ''}`}>
            <button type="button" onClick={() => setSel(i)} aria-pressed={sel === i} className="flex min-w-0 flex-1 flex-col px-4 py-2.5 text-left">
              <span className="truncate text-[14px] font-semibold">{f.label}{f.required && ' *'}</span>
              <span className="text-[12px] text-slate">{typeLabel(f)}{f.type === 'select' && f.options ? ` · ${t('optionCount', { count: f.options.length })}` : ''}</span>
            </button>
            <button type="button" aria-label={t('moveUp')} disabled={i === 0} onClick={() => move(i, -1)} className="text-[12px] text-slate disabled:opacity-30">↑</button>
            <button type="button" aria-label={t('moveDown')} disabled={i === fields.length - 1} onClick={() => move(i, 1)} className="text-[12px] text-slate disabled:opacity-30">↓</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5 p-3">
          <p className="m-0 w-full text-[12px] text-slate">{t('addField')}</p>
          {([['text', 'name', 'fullName'], ['email', 'email', 'email'], ['phone', 'phone', 'phone'], ['text', 'company', 'company'], ['consent', 'consent', 'custom'], ['text', 'custom', 'custom']] as const).map(([type, key, map], k) => (
            <button key={k} type="button" onClick={() => { onAdd(type, t(`presets.${key}`), map); setSel(fields.length); }} className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-dashed border-ring-control px-2.5 text-[13px] text-slate-strong">+ {t(`presets.${key}`)}</button>
          ))}
        </div>
      </div>
      <div className="min-w-0 bg-surface-sunken p-4">
        <div className="mb-3 flex items-center justify-between gap-2"><span className="text-[13px] text-slate">{t('livePreview')}</span>
          <div role="tablist" aria-label={t('livePreview')} className="inline-flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
            {(['desktop', 'mobile'] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={(m === 'mobile') === mobile} onClick={() => setMobile(m === 'mobile')} className={`h-7 rounded-[7px] px-6 text-[13px] ${(m === 'mobile') === mobile ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08)]' : 'font-medium text-slate-strong'}`}>{t(`view.${m}`)}</button>)}
          </div>
        </div>
        <div className={`mx-auto overflow-hidden rounded-[14px] bg-surface shadow-[0_0_0_1px_var(--k-ring)] ${mobile ? 'max-w-[360px]' : ''}`}>
          <div className="flex items-center gap-2.5 border-b border-divider px-5 py-3.5"><span aria-hidden className="size-7 rounded-[7px] bg-tag-clay-dot" /><span className="text-[14px] font-semibold">{workspace}</span></div>
          <div className="flex flex-col gap-5 p-6">
            <h3 className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.02em]">{name || t('untitled')}</h3>
            {fields.map((f, i) => <button key={f.key} type="button" onClick={() => setSel(i)} className={`rounded-[10px] text-left ${sel === i ? 'shadow-[0_0_0_1.5px_var(--k-jade)] ring-4 ring-jade-tint' : ''}`}><PreviewField f={f} /></button>)}
            <span className="flex h-12 items-center justify-center rounded-[10px] bg-tag-clay-dot text-[15px] font-semibold text-fg-on-primary">{t('submit')}</span>
          </div>
        </div>
      </div>
      <div className="border-l border-ring p-5 max-lg:border-t max-lg:border-l-0">
        {cur && sel !== null ? (
          <div className="flex flex-col gap-3">
            <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{`${t('fieldHead')} · ${typeLabel(cur)}`.toUpperCase()}</span>
            <FieldRow f={cur} onChange={(x) => setFields(fields.map((y, j) => (j === sel ? x : y)))} onRemove={() => { setFields(fields.filter((_, j) => j !== sel)); setSel(null); }} />
          </div>
        ) : <p className="m-0 text-[13.5px] text-slate">{t('pickField')}</p>}
      </div>
    </div>
  );
}

function FormDetail({ form }: { form: Form }) {
  const t = useTranslations('forms');
  const embed = useMk<{ published: boolean; scriptTag: string; hostedUrl: string }>(`/forms/${form.id}/embed`);
  const subs = useMk<Submission[]>(`/forms/${form.id}/submissions`);
  return (
    <div className="flex flex-col gap-2 text-sm">
      {embed.data && (
        <div className="flex flex-col gap-1">
          {!embed.data.published && <p className="text-fg-muted">{t('publishToEmbed')}</p>}
          <label className="text-fg-muted" htmlFor={`e-${form.id}`}>{t('embedScript')}</label><Input id={`e-${form.id}`} readOnly value={embed.data.scriptTag} onFocus={(e) => e.currentTarget.select()} />
          <label className="text-fg-muted" htmlFor={`h-${form.id}`}>{t('hostedPage')}</label><Input id={`h-${form.id}`} readOnly value={embed.data.hostedUrl} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      <h3 className="font-medium">{t('submissions')}</h3>
      {subs.isLoading ? <Skeleton className="h-8" /> : !subs.data?.length ? <p className="text-fg-muted">{t('noSubmissions')}</p> : (
        <ul className="flex flex-col gap-1">{subs.data.slice(0, 10).map((s) => <li key={s.id} className="flex gap-2"><span className="text-fg-muted">{new Date(s.createdAt).toLocaleString()}</span><span>{Object.values(s.data).filter((v) => typeof v === 'string').join(' · ')}</span>{s.utm.utm_campaign && <Tag>{s.utm.utm_campaign}</Tag>}</li>)}</ul>
      )}
    </div>
  );
}

export function FormsPage() {
  const t = useTranslations('forms');
  const forms = useRecords<Form>('marketingForm');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [audience, setAudience] = useState<Audience>('lead');
  const [basis, setBasis] = useState('');
  const [noticeVersion, setNoticeVersion] = useState('');
  const [noticeText, setNoticeText] = useState('');
  const [fields, setFields] = useState<FormField[]>([]);
  const [message, setMessage] = useState('');
  const [redirect, setRedirect] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { state } = useAuth();
  const workspace = state.me?.memberships.find((m) => m.slug === getTenant())?.name ?? '';
  // The notice records why we may PROCESS the data; only a consent box can allow us to COMMUNICATE.
  const settings = { successMessage: message || undefined, redirectUrl: redirect || undefined, audience, ...(basis ? { privacyNotice: { lawfulBasis: basis, version: noticeVersion || undefined, text: noticeText || undefined } } : {}) };
  const target = audience === 'contact' ? 'contact' : 'lead';
  const reset = () => { setEditing(null); setName(''); setSlug(''); setFields([]); setMessage(''); setRedirect(''); setAudience('lead'); setBasis(''); setNoticeVersion(''); setNoticeText(''); };
  const save = useMkAction(() => (editing ? api.patch(`/records/marketingForm/${editing}`, { name, slug, target, fields, settings }) : api.post('/records/marketingForm', { name, slug, target, fields, settings })), { success: t('saved'), onDone: reset });
  const publish = useMkAction((id: string) => api.post(`/forms/${id}/publish`), { success: t('published') });
  const addField = (type: FormField['type'], label: string, mapTo = 'custom') => setFields([...fields, { key: keyOf(label, fields.map((f) => f.key)), label, type, required: false, mapTo }]);
  const load = (f: Form) => { setEditing(f.id); setName(f.name); setSlug(f.slug); setAudience(audienceOf(f)); setBasis(f.settings?.privacyNotice?.lawfulBasis ?? ''); setNoticeVersion(f.settings?.privacyNotice?.version ?? ''); setNoticeText(f.settings?.privacyNotice?.text ?? ''); setFields(f.fields ?? []); setMessage(f.settings?.successMessage ?? ''); setRedirect(f.settings?.redirectUrl ?? ''); };

  return (
    <MarketingFrame title={t('title')} section="forms">
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{editing ? t('edit') : t('new')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => { setName(e.target.value); if (!editing) setSlug(slugify(e.target.value)); }} />}</Field>
          <Field label={t('slug')}>{(id) => <Input id={id} value={slug} onChange={(e) => setSlug(e.target.value)} />}</Field>
          <Field label={t('audience')} hint={t(`audienceHint.${audience}`)}>{(id) => <Select id={id} value={audience} onValueChange={(v) => setAudience(v as Audience)} options={AUDIENCES.map((a) => ({ value: a, label: t(`audiences.${a}`) }))} />}</Field>
        </div>
        <FormPanes fields={fields} setFields={setFields} name={name} workspace={workspace} onAdd={addField} />
        <p className="text-xs text-fg-muted">{t('utmNote')}</p>
        <div className="flex flex-col gap-2 rounded border border-border p-2">
          <p className="text-sm font-medium">{t('notice')}</p>
          <p className="text-xs text-fg-muted">{t('noticeHint')}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('processingBasis')}>{(id) => <Select id={id} value={basis || 'none'} onValueChange={(v) => setBasis(v === 'none' ? '' : v)} options={[{ value: 'none', label: t('noNotice') }, ...BASES.map((b) => ({ value: b, label: t(`basis.${b}`) }))]} />}</Field>
            <Field label={t('noticeVersion')}>{(id) => <Input id={id} value={noticeVersion} disabled={!basis} onChange={(e) => setNoticeVersion(e.target.value)} />}</Field>
            <Field label={t('noticeText')}>{(id) => <Input id={id} value={noticeText} disabled={!basis} onChange={(e) => setNoticeText(e.target.value)} />}</Field>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('successMessage')}>{(id) => <Input id={id} value={message} onChange={(e) => setMessage(e.target.value)} />}</Field>
          <Field label={t('redirectUrl')}>{(id) => <Input id={id} type="url" value={redirect} onChange={(e) => setRedirect(e.target.value)} />}</Field>
        </div>
        <div className="flex gap-2"><Button variant="primary" disabled={!name.trim()} onClick={() => save.mutate(undefined)}>{t('save')}</Button>{editing && <Button variant="ghost" onClick={reset}>{t('cancel')}</Button>}</div>
      </Card>

      {forms.isLoading ? <Skeleton className="h-24" /> : forms.data?.map((f) => (
        <Card key={f.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{f.name}</strong><Tag color={f.status === 'published' ? 'green' : 'gray'}>{t(`status.${f.status}`)}</Tag>
            <span className="text-sm text-fg-muted">{t('submissionCount', { count: f.submitCount })}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => load(f)}>{t('edit')}</Button>
              {f.status !== 'published' && <Button size="sm" variant="primary" onClick={() => publish.mutate(f.id)}>{t('publish')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setOpen(open === f.id ? null : f.id)}>{t('details')}</Button>
            </span>
          </div>
          {open === f.id && <FormDetail form={f} />}
        </Card>
      ))}
    </MarketingFrame>
  );
}
