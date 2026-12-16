'use client';

import { PageTitle } from '@/shell/page-chrome';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FormField } from '@kasuwa/shared';
import { AccountsIcon, CallIcon, ContactsIcon, CopyIcon, DragHandleIcon, EmailIcon, Field, Input, LinkIcon, MapFoldIcon, OpportunitiesIcon, PlusIcon, Select, ShieldIcon, Skeleton, Textarea, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';
import { SwitchRow, fieldBox, fieldLabel } from '@/features/marketing/mkt-b-ui';
import { Crumbs, Pill, RelayPage, Seg, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { BASES, MAPS, keyOf, slugify, type Audience, type Brand, type Form, type FormSettings } from './form-model';

type Summary = { views: number; submissions: number; conversion: number | null; journeys: { id: string; name: string }[]; eventName: string | null; assignment: string | null };
type Submission = { id: string; data: Record<string, unknown>; utm: Record<string, string>; createdAt: string };
type Draft = { name: string; slug: string; audience: Audience; fields: FormField[]; settings: FormSettings };
type Tab = 'build' | 'settings' | 'submissions';

const AUDIENCES: Audience[] = ['lead', 'contact', 'lead_and_contact'];
const BRAND_DEFAULT = '#7A3E1D';
// The hosted page is the customer's own paper-and-ink page, not app chrome, so it keeps its own neutral palette.
const PAPER = { page: '#FBF8F4', ink: '#1F2430', border: '#D9D4CE', hint: '#8A8580', box: '#A8A29A', note: '#0B5A54' };

const iconFor = (f: FormField) => (f.type === 'consent' ? ShieldIcon : f.type === 'email' ? EmailIcon : f.type === 'phone' ? CallIcon : f.mapTo === 'company' ? AccountsIcon : f.mapTo === 'city' ? MapFoldIcon : f.mapTo === 'fullName' || f.mapTo === 'firstName' || f.mapTo === 'lastName' || f.mapTo === 'jobTitle' ? ContactsIcon : OpportunitiesIcon);

function useSavesTo() {
  const t = useTranslations('mktB.builder.map');
  return (f: FormField, short = false): string => {
    if (f.type === 'consent') return t('consent', { channel: t(`channel.${f.consent?.channel ?? 'email'}`) });
    if (f.type === 'hidden') return t('hidden');
    return short && f.mapTo === 'company' ? t('companyShort') : t(MAPS.includes(f.mapTo as (typeof MAPS)[number]) ? f.mapTo : 'custom');
  };
}

function PreviewField({ f, selected, onSelect, placeholderFallback, privacy }: { f: FormField; selected: boolean; onSelect: () => void; placeholderFallback: string; privacy?: string }) {
  if (f.type === 'hidden') return null;
  const star = f.required ? ' *' : '';
  if (f.type === 'consent' || f.type === 'checkbox') {
    return (
      <button type="button" onClick={onSelect} className="flex items-start gap-2 rounded-[6px] border-0 bg-transparent p-0 text-left text-[13px] leading-normal outline-none focus-visible:ring-2 focus-visible:ring-focus" style={{ color: PAPER.ink }}>
        <span aria-hidden className={cn('mt-0.5 size-4 flex-none rounded-[3px] bg-white')} style={{ boxShadow: selected ? 'inset 0 0 0 2px var(--k-jade)' : `inset 0 0 0 1.5px ${PAPER.box}` }} />
        <span>{f.label}{star}{privacy && <> <u>{privacy}</u></>}</span>
      </button>
    );
  }
  return (
    <button type="button" onClick={onSelect} className="flex w-full min-w-0 flex-col gap-1 border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus">
      <span className="text-[13px] font-semibold" style={{ color: PAPER.ink }}>{f.label}{star}</span>
      <span className={cn('flex min-h-10 items-center rounded-[8px] bg-white px-3 text-[14px]', f.type === 'textarea' && 'min-h-20 items-start py-2.5')} style={{ boxShadow: selected ? 'inset 0 0 0 2px var(--k-jade)' : `inset 0 0 0 1px ${PAPER.border}`, color: PAPER.hint }}>{f.placeholder ?? (f.type === 'select' ? placeholderFallback : '')}</span>
    </button>
  );
}

function Preview({ draft, workspace, mobile, selected, onSelect }: { draft: Draft; workspace: string; mobile: boolean; selected: number | null; onSelect: (i: number) => void }) {
  const t = useTranslations('mktB.builder');
  const brand: Brand = draft.settings.brand ?? {};
  const color = brand.color ?? BRAND_DEFAULT;
  const items: ReactNodeItem[] = [];
  for (let i = 0; i < draft.fields.length; i++) {
    const f = draft.fields[i]!;
    const next = draft.fields[i + 1];
    const lastConsent = draft.fields.map((y) => y.type).lastIndexOf('consent');
    const el = (x: FormField, j: number) => <PreviewField key={x.key} f={x} selected={selected === j} onSelect={() => onSelect(j)} placeholderFallback={t('preview.choose')} privacy={draft.settings.privacyNotice && j === lastConsent ? t('preview.privacy') : undefined} />;
    if (!mobile && f.type === 'text' && (f.mapTo === 'company' || f.mapTo === 'jobTitle') && next?.type === 'select') {
      items.push({ key: f.key, node: <div className="grid grid-cols-2 gap-3">{el(f, i)}{el(next, i + 1)}</div>, helper: undefined });
      i++;
      continue;
    }
    items.push({ key: f.key, node: el(f, i), helper: f.helper });
  }
  return (
    <div className={cn('flex flex-col overflow-hidden rounded-card shadow-[0_0_0_1px_var(--k-ring)]', mobile && 'mx-auto w-full max-w-[360px]')} style={{ background: PAPER.page }}>
      <div className="flex h-24 items-end px-6 py-4 text-white" style={{ background: color }}>
        <span className="flex flex-col gap-0.5"><span className="text-[12px] font-semibold tracking-[0.08em] uppercase opacity-80">{brand.eyebrow || workspace}</span><span className="text-2xl font-semibold">{brand.headline || draft.name || t('untitled')}</span></span>
      </div>
      <div className="flex flex-col gap-3 p-6">
        {items.map((it) => <div key={it.key} className="flex flex-col gap-1">{it.node}{it.helper && <span className="text-[12px]" style={{ color: PAPER.note }}>{it.helper}</span>}</div>)}
        <span className="flex h-11 items-center justify-center rounded-[8px] text-[14px] font-semibold text-white" style={{ background: color }}>{brand.button || t('preview.submit')}</span>
      </div>
    </div>
  );
}
type ReactNodeItem = { key: string; node: ReactNode; helper: string | undefined };

function FieldPanel({ f, onChange, onRemove }: { f: FormField; onChange: (f: FormField) => void; onRemove: () => void }) {
  const t = useTranslations('mktB.builder.panel');
  const m = useTranslations('mktB.builder.map');
  const matchable = f.type === 'phone' || f.type === 'email';
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 min-w-0 truncate text-lg font-semibold">{f.label || t('untitled')}</h2><span className="flex-none text-[13px] text-slate">{t('selected')}</span></div>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('label')}</span><input className={fieldBox} value={f.label} onChange={(e) => onChange({ ...f, label: e.target.value })} /></label>
      {f.type === 'consent' ? (
        <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('consentFor')}</span>
          <Select value={f.consent?.channel ?? 'email'} onValueChange={(c) => onChange({ ...f, consent: { channel: c as 'email' | 'whatsapp' | 'sms', purpose: f.consent?.purpose ?? 'marketing' } })} options={(['email', 'whatsapp', 'sms'] as const).map((c) => ({ value: c, label: m(`channel.${c}`) }))} className="h-10 w-full" /></label>
      ) : f.type !== 'hidden' && f.type !== 'checkbox' && (
        <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('savesTo')}</span>
          <Select value={MAPS.includes(f.mapTo as (typeof MAPS)[number]) ? f.mapTo : 'custom'} onValueChange={(mapTo) => onChange({ ...f, mapTo })} options={MAPS.map((x) => ({ value: x, label: m(x) }))} className="h-10 w-full" /></label>
      )}
      {f.type === 'select' && <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('options')}</span><input className={fieldBox} value={(f.options ?? []).join(', ')} onChange={(e) => onChange({ ...f, options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /><span className="text-[12px] text-slate">{t('optionsHint')}</span></label>}
      {f.type !== 'consent' && f.type !== 'hidden' && (
        <div className="flex flex-col gap-1">
          <span className={fieldLabel}>{t('validation')}</span>
          <span className={cn(fieldBox, 'text-ink')}>{t(`validate.${f.type}`)}</span>
          {(f.type === 'phone' || f.type === 'email') && <span className="text-[12px] text-slate">{t(`validateHint.${f.type}`)}</span>}
        </div>
      )}
      <label className="flex flex-col gap-1"><span className={fieldLabel}>{t('helper')}</span><input className={fieldBox} value={f.helper ?? ''} onChange={(e) => onChange({ ...f, helper: e.target.value || undefined })} /></label>
      <div className="flex flex-col gap-2.5">
        <SwitchRow on={f.required} label={t('required')} onChange={(required) => onChange({ ...f, required })}>{t('required')}</SwitchRow>
        {matchable && <SwitchRow on disabled label={t('match')} onChange={() => undefined}>{t(f.type === 'phone' ? 'matchPhone' : 'matchEmail')}</SwitchRow>}
        {f.type === 'phone' && <SwitchRow on={false} disabled label={t('verify')} onChange={() => undefined}>{t('verify')}</SwitchRow>}
      </div>
      <button type="button" onClick={onRemove} className="self-start border-0 bg-transparent p-0 text-[13px] font-medium text-status-critical-text underline outline-none focus-visible:ring-2 focus-visible:ring-focus">{t('remove')}</button>
    </section>
  );
}

const ADD: { key: string; make: (label: string) => Partial<FormField> }[] = [
  { key: 'text', make: () => ({ type: 'text' }) },
  { key: 'phone', make: () => ({ type: 'phone', mapTo: 'phone' }) },
  { key: 'email', make: () => ({ type: 'email', mapTo: 'email' }) },
  { key: 'dropdown', make: () => ({ type: 'select', options: ['Option 1', 'Option 2'] }) },
  { key: 'longText', make: () => ({ type: 'textarea' }) },
  { key: 'consent', make: () => ({ type: 'consent', consent: { channel: 'whatsapp', purpose: 'marketing' } }) },
  { key: 'utm', make: () => ({ type: 'hidden' }) },
];

export function FormBuilderPage({ id }: { id?: string }) {
  const t = useTranslations('mktB.builder');
  const s = useTranslations('mktB.forms');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const { state } = useAuth();
  const workspace = (state.me?.memberships.find((m) => m.slug === tenant)?.name ?? '').toUpperCase();
  const savesTo = useSavesTo();
  const records = useRecords<Form>('marketingForm', 200);
  const loaded = useMemo(() => (id ? records.data?.find((x) => x.id === id) : undefined), [id, records.data]);
  const summary = useMk<Summary>(id ? `/marketing/forms/${id}/summary` : null);
  const embed = useMk<{ published: boolean; scriptTag: string; hostedUrl: string }>(id ? `/forms/${id}/embed` : null);
  const subs = useMk<Submission[]>(id ? `/forms/${id}/submissions` : null);
  const events = useRecords<{ id: string; name: string }>('marketingEvent', 100);
  const [draft, setDraft] = useState<Draft | null>(id ? null : { name: '', slug: '', audience: 'lead', fields: [], settings: {} });
  const [base, setBase] = useState<string>('');
  const [tab, setTab] = useState<Tab>('build');
  const [sel, setSel] = useState<number | null>(null);
  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    if (!loaded || draft) return;
    const d: Draft = { name: loaded.name, slug: loaded.slug, audience: loaded.settings?.audience ?? (loaded.target === 'contact' ? 'contact' : 'lead'), fields: loaded.fields ?? [], settings: loaded.settings ?? {} };
    setDraft(d);
    setBase(JSON.stringify(d));
    setSel(d.fields.length ? Math.min(1, d.fields.length - 1) : null);
  }, [loaded, draft]);

  const payload = (d: Draft) => ({ name: d.name.trim(), slug: d.slug || slugify(d.name), target: d.audience === 'contact' ? 'contact' : 'lead', fields: d.fields, settings: { ...d.settings, audience: d.audience } });
  const published = loaded?.status === 'published';
  const dirty = !!draft && JSON.stringify(draft) !== base;
  const save = useMkAction(async (publish: boolean) => {
    if (!draft) return null;
    let formId = id;
    if (formId) await api.patch(`/records/marketingForm/${formId}`, payload(draft));
    else formId = (await api.post<{ data: { id: string } }>('/records/marketingForm', payload(draft))).data.id;
    if (publish && !published) await api.post(`/forms/${formId}/publish`);
    return { formId, publish };
  }, {
    onDone: (r) => {
      if (!r) return;
      notify.success(r.publish ? s('published') : t('saved'));
      if (!id) router.replace(`/${tenant}/marketing/forms/${r.formId}`);
      else setBase(JSON.stringify(draft));
    },
  });
  const linkEvent = useMkAction(async (eventId: string) => {
    if (!id || !draft) return;
    await api.patch(`/records/marketingEvent/${eventId}`, { formId: id });
    setDraft({ ...draft, settings: { ...draft.settings, eventId } });
  }, { success: t('settings.eventLinked') });

  if (!draft || (id && records.isLoading)) return <RelayPage><MarketingNav current="forms" /><Skeleton className="h-64" /></RelayPage>;
  if (id && !loaded) return <RelayPage><MarketingNav current="forms" /><p className="m-0 text-md text-slate">{t('notFound')}</p></RelayPage>;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setSettings = (patch: Partial<FormSettings>) => setDraft({ ...draft, settings: { ...draft.settings, ...patch } });
  const setField = (i: number, x: FormField) => set({ fields: draft.fields.map((y, j) => (j === i ? x : y)) });
  const add = (a: (typeof ADD)[number]) => {
    const label = t(`add.${a.key}`);
    const key = a.key === 'utm' ? (['utm_source', 'utm_medium', 'utm_campaign'].find((k) => !draft.fields.some((x) => x.key === k)) ?? keyOf(label, draft.fields.map((x) => x.key))) : keyOf(label, draft.fields.map((x) => x.key));
    set({ fields: [...draft.fields, { key, label: a.key === 'utm' ? key : label, type: 'text', required: false, mapTo: 'custom', ...a.make(label) } as FormField] });
    setSel(draft.fields.length);
  };
  const cur = sel !== null ? draft.fields[sel] : undefined;
  const title = draft.name.trim() || t('untitled');
  const audiencePhrase = t(`creates.${draft.audience}`);
  const sub = [
    summary.data ? t('sub.submissions', { count: f.number(summary.data.submissions) }) : null,
    summary.data?.conversion != null ? t('sub.ofViews', { pct: summary.data.conversion.toFixed(1) }) : null,
    summary.data?.journeys.length ? t('sub.startsJourney', { creates: audiencePhrase, name: summary.data.journeys[0]!.name }) : summary.data?.eventName ? t('sub.registers', { creates: audiencePhrase, name: summary.data.eventName }) : audiencePhrase,
  ].filter(Boolean).join(' · ');
  const hostedShort = embed.data?.hostedUrl.replace(/^https?:\/\//, '') ?? `${draft.slug || slugify(draft.name) || '…'}`;
  const copy = (text: string | undefined, msg: string) => { if (text) { void navigator.clipboard?.writeText(text); notify.success(msg); } };
  const basisLabel = (b: string) => t(`settings.basis.${b}`);
  const notice = draft.settings.privacyNotice;

  return (
    <RelayPage>
      <MarketingNav current="forms" />
      <PageTitle>{title}</PageTitle>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/forms` }, { label: t('crumb.forms'), href: `/${tenant}/marketing/forms` }, title]} />
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label={t('settings.name')} placeholder={t('namePlaceholder')} value={draft.name} onChange={(e) => set({ name: e.target.value, ...(id ? {} : { slug: slugify(e.target.value) }) })} className="m-0 min-w-[8ch] max-w-full flex-[0_1_auto] bg-transparent [field-sizing:content] text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled" />
            {id && <Pill tone={published ? 'jade' : 'neutral'}>{published ? t('active') : t('draft')}</Pill>}
            {dirty && id && <Pill tone="champagne">{t('unpublished')}</Pill>}
          </div>
          <span className="text-md text-slate tabular-nums">{sub}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Seg size={32} label={t('tabs.label')} value={tab} onChange={setTab} options={[{ value: 'build', label: t('tabs.build') }, { value: 'settings', label: t('tabs.settings') }, { value: 'submissions', label: t('tabs.submissions') }]} />
          {!published && <button type="button" className={relBtn} disabled={!draft.name.trim() || save.isPending} onClick={() => save.mutate(false)}>{t('saveDraft')}</button>}
          <button type="button" className={relPrimary} disabled={!draft.name.trim() || save.isPending || (published && !dirty)} onClick={() => save.mutate(true)}>{published ? t('publishChanges') : t('publish')}</button>
        </div>
      </div>

      {tab === 'build' && (
        <div className="grid grid-cols-[340px_minmax(0,1fr)_340px] items-start gap-5 max-xl:grid-cols-[300px_minmax(0,1fr)] max-lg:grid-cols-1">
          <section className="flex min-w-0 flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('fields.title')}</h2><span className="text-[13px] text-slate">{t('fields.count', { count: draft.fields.length })}</span></div>
            {draft.fields.length === 0 && <p className="m-0 py-2 text-[13px] text-slate">{t('fields.empty')}</p>}
            {draft.fields.map((x, i) => {
              const Icon = iconFor(x);
              const on = sel === i;
              return (
                <button key={x.key} type="button" onClick={() => setSel(i)} aria-pressed={on} className={cn('flex min-h-12 w-full items-center gap-2.5 rounded-[10px] border-0 px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'bg-jade-tint shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'bg-transparent shadow-[inset_0_0_0_1px_var(--k-ring)]')}>
                  <DragHandleIcon size={14} className="flex-none text-slate" aria-hidden />
                  <Icon size={14} className="flex-none text-slate-strong" aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-medium">{x.label}{x.required && <span className="text-status-critical-text"> *</span>}</span><span className="truncate text-[12px] text-slate">{t('fields.saves', { to: savesTo(x, true) })}{x.type === 'consent' && !x.required ? ` · ${t('fields.optional')}` : ''}</span></span>
                </button>
              );
            })}
            <span className="pt-1 text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('fields.add')}</span>
            <div className="flex flex-wrap gap-1.5">
              {ADD.map((a) => <button key={a.key} type="button" onClick={() => add(a)} className="inline-flex h-7 items-center gap-1 rounded-full border-0 bg-transparent px-2.5 text-[13px] text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={12} aria-hidden />{t(`addChip.${a.key}`)}</button>)}
            </div>
          </section>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-3"><span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('preview.title')}</span>
              <Seg label={t('preview.title')} value={mobile ? 'mobile' : 'desktop'} onChange={(v) => setMobile(v === 'mobile')} options={[{ value: 'desktop', label: t('preview.desktop') }, { value: 'mobile', label: t('preview.mobile') }]} /></div>
            <Preview draft={draft} workspace={workspace} mobile={mobile} selected={sel} onSelect={setSel} />
            <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-surface-sunken p-3">
              <LinkIcon size={16} className="flex-none text-slate-strong" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-slate-strong">{hostedShort}</span>
              <button type="button" disabled={!embed.data} className={cn(relBtn, 'h-8 border-0 bg-transparent text-slate-strong')} onClick={() => copy(embed.data?.hostedUrl, t('copied'))}><CopyIcon size={14} aria-hidden />{t('copyLink')}</button>
              <button type="button" disabled={!embed.data} className={cn(relBtn, 'h-8 border-0 bg-transparent text-slate-strong')} onClick={() => copy(embed.data?.scriptTag, t('copied'))}>{t('embedCode')}</button>
            </div>
            {embed.data && !embed.data.published && <p className="m-0 text-[13px] text-slate">{t('publishToEmbed')}</p>}
          </div>
          <div className="flex min-w-0 flex-col gap-5 max-xl:col-span-2 max-lg:col-span-1">
            {cur && sel !== null ? <FieldPanel f={cur} onChange={(x) => setField(sel, x)} onRemove={() => { set({ fields: draft.fields.filter((_, j) => j !== sel) }); setSel(null); }} /> : (
              <section className="flex flex-col gap-2 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]"><h2 className="m-0 text-lg font-semibold">{t('panel.none')}</h2><p className="m-0 text-[13px] text-slate">{t('panel.pick')}</p></section>
            )}
            <section className="flex min-w-0 flex-col gap-2.5 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
              <h2 className="m-0 text-lg font-semibold">{t('after.title')}</h2>
              {[
                [t('after.create'), `${t(`after.audience.${draft.audience}`)}${summary.data?.assignment && draft.audience !== 'contact' ? ` · ${t('after.owner', { method: summary.data.assignment })}` : ''}`],
                [t('after.journey'), summary.data?.journeys.length ? summary.data.journeys.map((j) => j.name).join(', ') : t('after.none')],
                ...(summary.data?.eventName ? [[t('after.event'), summary.data.eventName]] : []),
                [t('after.basis'), notice ? `${basisLabel(notice.lawfulBasis)}${notice.version ? ` · ${t('after.notice', { version: notice.version })}` : ''}` : t('after.noNotice')],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-1.5 text-[14px]"><span className="text-slate-strong">{k}</span><span className="text-right tabular-nums">{v}</span></div>)}
            </section>
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <section className="grid max-w-[880px] gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)] sm:grid-cols-2">
          <Field label={t('settings.name')}>{(fid) => <Input id={fid} value={draft.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label={t('settings.slug')}>{(fid) => <Input id={fid} value={draft.slug} onChange={(e) => set({ slug: e.target.value })} />}</Field>
          <Field label={t('settings.audience')} hint={t(`settings.audienceHint.${draft.audience}`)}>{(fid) => <Select id={fid} value={draft.audience} onValueChange={(v) => set({ audience: v as Audience })} options={AUDIENCES.map((a) => ({ value: a, label: t(`settings.audiences.${a}`) }))} />}</Field>
          <Field label={t('settings.purpose')}>{(fid) => <Select id={fid} value={draft.settings.purpose ?? 'lead_capture'} onValueChange={(v) => setSettings({ purpose: v as 'lead_capture' | 'survey' })} options={[{ value: 'lead_capture', label: s('type.lead_capture') }, { value: 'survey', label: s('type.survey') }]} />}</Field>
          <Field label={t('settings.event')} hint={t('settings.eventHint')}>{(fid) => <Select id={fid} value={draft.settings.eventId} placeholder={t('settings.noEvent')} onValueChange={(v) => (id ? linkEvent.mutate(v) : setSettings({ eventId: v }))} options={(events.data ?? []).map((e) => ({ value: e.id, label: e.name }))} />}</Field>
          <Field label={t('settings.success')}>{(fid) => <Input id={fid} value={draft.settings.successMessage ?? ''} onChange={(e) => setSettings({ successMessage: e.target.value || undefined })} />}</Field>
          <Field label={t('settings.redirect')}>{(fid) => <Input id={fid} type="url" value={draft.settings.redirectUrl ?? ''} onChange={(e) => setSettings({ redirectUrl: e.target.value || undefined })} />}</Field>
          <div className="flex flex-col gap-3 rounded-[12px] p-4 shadow-[inset_0_0_0_1px_var(--k-ring)] sm:col-span-2">
            <div><p className="m-0 text-[14px] font-semibold">{t('settings.notice')}</p><p className="m-0 text-[13px] text-slate">{t('settings.noticeHint')}</p></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t('settings.basisLabel')}>{(fid) => <Select id={fid} value={notice?.lawfulBasis ?? 'none'} onValueChange={(v) => setSettings({ privacyNotice: v === 'none' ? undefined : { ...notice, lawfulBasis: v } })} options={[{ value: 'none', label: t('settings.noNotice') }, ...BASES.map((b) => ({ value: b, label: basisLabel(b) }))]} />}</Field>
              <Field label={t('settings.noticeVersion')}>{(fid) => <Input id={fid} value={notice?.version ?? ''} disabled={!notice} onChange={(e) => notice && setSettings({ privacyNotice: { ...notice, version: e.target.value || undefined } })} />}</Field>
              <Field label={t('settings.noticeText')}>{(fid) => <Textarea id={fid} rows={2} value={notice?.text ?? ''} disabled={!notice} onChange={(e) => notice && setSettings({ privacyNotice: { ...notice, text: e.target.value || undefined } })} />}</Field>
            </div>
          </div>
          <div className="grid gap-3 sm:col-span-2 sm:grid-cols-4">
            <Field label={t('settings.brandEyebrow')}>{(fid) => <Input id={fid} value={draft.settings.brand?.eyebrow ?? ''} onChange={(e) => setSettings({ brand: { ...draft.settings.brand, eyebrow: e.target.value || undefined } })} />}</Field>
            <Field label={t('settings.brandHeadline')}>{(fid) => <Input id={fid} value={draft.settings.brand?.headline ?? ''} onChange={(e) => setSettings({ brand: { ...draft.settings.brand, headline: e.target.value || undefined } })} />}</Field>
            <Field label={t('settings.brandButton')}>{(fid) => <Input id={fid} value={draft.settings.brand?.button ?? ''} onChange={(e) => setSettings({ brand: { ...draft.settings.brand, button: e.target.value || undefined } })} />}</Field>
            <Field label={t('settings.brandColor')}>{(fid) => <Input id={fid} value={draft.settings.brand?.color ?? ''} placeholder={BRAND_DEFAULT} onChange={(e) => setSettings({ brand: { ...draft.settings.brand, color: /^#[0-9a-fA-F]{6}$/.test(e.target.value) ? e.target.value : e.target.value ? draft.settings.brand?.color : undefined } })} />}</Field>
          </div>
        </section>
      )}

      {tab === 'submissions' && (
        <section className="overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]">
          {!id ? <p className="m-0 p-6 text-center text-md text-slate">{t('subs.saveFirst')}</p> : subs.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : !subs.data?.length ? <p className="m-0 p-6 text-center text-md text-slate">{t('subs.empty')}</p> : (
            <ul className="m-0 list-none p-0">{subs.data.slice(0, 50).map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 border-b border-divider px-4 py-3 text-[14px]">
                <span className="w-44 flex-none text-[13px] text-slate tabular-nums">{f.dateTime(x.createdAt)}</span>
                <span className="min-w-0 flex-1 truncate">{Object.values(x.data).filter((v) => typeof v === 'string').join(' · ')}</span>
                {x.utm.utm_campaign && <Pill tone="neutral">{x.utm.utm_campaign}</Pill>}
              </li>
            ))}</ul>
          )}
        </section>
      )}
    </RelayPage>
  );
}
