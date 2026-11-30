'use client';

import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { CloseIcon, EmailIcon, EmptyState, PlusIcon, Skeleton, SmsIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCommerceAction, useCommerceGet } from '@/features/catalog/commerce';
import { relBtn, Seg, Surface } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { Labelled, LabelledSelect, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { daysOf, TERM_CODES, termsFromDays, type TermCode } from './payment-terms';

type Step = { id: string; offsetDays: number; channel: 'whatsapp' | 'email' };
type Schedule = { enabled: boolean; sendHour: number; steps: Step[] };
type AutoSend = { enabled: boolean; channels: Step['channel'][] };
type Settings = { paymentTermsDays: number; invoiceReminders: Schedule; autoSendInvoices?: AutoSend };
type Draft = { schedule: Schedule; autoSend: AutoSend; terms: { code: TermCode; custom: string } };

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const newId = () => `step-${Math.random().toString(36).slice(2, 8)}`;
type Kind = 'before' | 'on' | 'after';
const kindOf = (o: number): Kind => (o < 0 ? 'before' : o === 0 ? 'on' : 'after');

/** The design's invoice preview, in the workspace's name, so admins see roughly what customers get. */
function Preview({ days }: { days: number | null }) {
  const t = useTranslations('intg.invoices.preview');
  const { tenant } = useParams<{ tenant: string }>();
  const { state } = useAuth();
  const name = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{t('title')}</span>
      <div className="flex flex-col gap-3 rounded-[12px] bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-start justify-between gap-3">
          <span aria-hidden className="flex h-7 items-center rounded-[8px] bg-rail px-2 text-[12px] font-bold text-white">{initials}</span>
          <span className="flex flex-col items-end text-[12px]"><span className="font-semibold">{t('invoice')}</span><span className="text-slate">INV-00001</span></span>
        </div>
        <span className="flex flex-col text-[12px] leading-normal text-slate"><span>{t('billTo')}</span><span>{days === null ? t('dueUnknown') : days === 0 ? t('dueOnReceipt') : t('dueIn', { days })}</span></span>
        <div className="flex justify-between border-t border-divider pt-2 text-[12px]"><span>{t('line')}</span><span className="tabular-nums">—</span></div>
        <div className="flex justify-between border-t border-divider pt-2 text-[12px] font-semibold"><span>{t('total')}</span><span className="tabular-nums">—</span></div>
        <span className="flex h-7 items-center justify-center rounded-[8px] bg-jade text-[12px] font-semibold text-white">{t('payNow')}</span>
      </div>
      <span className="text-[12px] leading-normal text-slate">{t('note')}</span>
    </section>
  );
}

/** Settings → Invoices: default payment terms, send on issue and the automatic reminder schedule. Admins only. */
export function SettingsInvoicesPage() {
  const t = useTranslations('invoiceSettings');
  const ti = useTranslations('intg.invoices');
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('COMMERCE_ADMIN') ?? false;
  const settings = useCommerceGet<Settings>('/commerce/settings', isAdmin);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState('');

  useEffect(() => {
    if (!settings.data) return;
    const tf = termsFromDays(settings.data.paymentTermsDays);
    const d: Draft = { schedule: settings.data.invoiceReminders, autoSend: settings.data.autoSendInvoices ?? { enabled: false, channels: ['whatsapp', 'email'] }, terms: { code: tf.code, custom: tf.customDays } };
    setDraft(d);
    setBase(JSON.stringify(d));
  }, [settings.data]);

  const termDays = draft ? daysOf({ code: draft.terms.code, customDays: draft.terms.custom }) : null;
  const valid = !!draft && (!draft.autoSend.enabled || draft.autoSend.channels.length > 0) && termDays !== null && draft.schedule.steps.every((s) => Number.isInteger(s.offsetDays) && s.offsetDays >= -60 && s.offsetDays <= 180);
  const dirty = !!draft && JSON.stringify(draft) !== base;
  const save = useCommerceAction(() => api.put('/commerce/settings', { paymentTermsDays: termDays, invoiceReminders: draft!.schedule, autoSendInvoices: draft!.autoSend }), { success: t('saved') });
  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const [submitMsg, setSubmitMsg] = useState<{ ok: boolean; text: string }[]>([]);
  const submitTpl = useCommerceAction(() => api.post<{ data: { language: string; ok: boolean; status?: string; error?: string }[] }>('/channels/templates/submit-standard', { name: 'invoice_reminder' }), {
    onDone: (r) => setSubmitMsg(r.data.length ? r.data.map((x) => ({ ok: x.ok, text: x.ok ? t('reminders.submitOk', { language: x.language.toUpperCase() }) : `${x.language.toUpperCase()}: ${x.error ?? ''}` })) : [{ ok: true, text: t('reminders.submitNone') }]),
  });
  const stepTitle = (o: number) => (o === 0 ? ti('dueDate') : o < 0 ? ti('daysBefore', { n: Math.abs(o) }) : ti('daysAfter', { n: o }));

  let body: React.ReactNode = null;
  if (profile.isPending || (isAdmin && !draft)) body = <Skeleton className="h-40 w-full" />;
  else if (!isAdmin) body = <Surface className="p-6"><EmptyState title={t('adminOnly')} /></Surface>;
  else if (draft) {
    const { schedule, autoSend, terms } = draft;
    const setStep = (id: string, p: Partial<Step>) => patch({ schedule: { ...schedule, steps: schedule.steps.map((x) => (x.id === id ? { ...x, ...p } : x)) } });
    const sorted = [...schedule.steps].sort((a, b) => a.offsetDays - b.offsetDays);
    body = (
      <>
        <SettingsCard>
          <SettingsBlock title={ti('terms.title')} description={ti('terms.hint')}>
            <Labelled label={t('terms.default')} hint={ti('terms.help')}>
              {() => (
                <div className="flex flex-wrap items-center gap-3">
                  <Seg className="max-w-full overflow-x-auto" label={t('terms.default')} size={32} value={terms.code} onChange={(v) => patch({ terms: { code: v, custom: terms.custom } })}
                    options={TERM_CODES.map((c) => ({ value: c, label: t(`terms.${c}`) }))} />
                  {terms.code === 'CUSTOM' && <div className="w-24"><YouInput aria-label={t('terms.days')} inputMode="numeric" value={terms.custom} onChange={(e) => patch({ terms: { code: 'CUSTOM', custom: e.target.value.replace(/\D/g, '').slice(0, 3) } })} /></div>}
                </div>
              )}
            </Labelled>
            <span className="text-[13px] leading-normal text-slate">{ti('terms.notYet')}</span>
          </SettingsBlock>
          <SettingsBlock title={ti('sending.title')} description={ti('sending.hint')}>
            <ToggleRow title={t('autoSend.enabled')} hint={t('autoSend.hint')} checked={autoSend.enabled} onChange={(c) => patch({ autoSend: { ...autoSend, enabled: c } })} />
            {autoSend.enabled && (
              <div className="flex flex-wrap gap-4" role="group" aria-label={t('autoSend.channels')}>
                {(['whatsapp', 'email'] as const).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-md text-ink">
                    <input type="checkbox" checked={autoSend.channels.includes(c)} onChange={(e) => patch({ autoSend: { ...autoSend, channels: e.target.checked ? [...autoSend.channels, c] : autoSend.channels.filter((x) => x !== c) } })} />
                    {t(`reminders.${c}`)}
                  </label>
                ))}
              </div>
            )}
          </SettingsBlock>
          <SettingsBlock title={ti('reminders.title')} description={ti('reminders.hint')}>
            <ToggleRow title={t('reminders.enabled')} hint={t('reminders.hint')} checked={schedule.enabled} onChange={(c) => patch({ schedule: { ...schedule, enabled: c } })} />
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              {sorted.map((s) => {
                const kind = kindOf(s.offsetDays);
                const Ico = s.channel === 'email' ? EmailIcon : SmsIcon;
                return (
                  <div key={s.id} className={`flex flex-col gap-2 rounded-card p-3 shadow-[0_0_0_1px_var(--k-ring)] ${kind === 'on' ? 'bg-jade-tint' : 'bg-surface'}`}>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{stepTitle(s.offsetDays)}</span>
                      <button type="button" aria-label={t('reminders.remove')} title={t('reminders.remove')} className="flex size-7 items-center justify-center rounded-[8px] border-0 bg-transparent text-slate hover:bg-surface-sunken" onClick={() => patch({ schedule: { ...schedule, steps: schedule.steps.filter((x) => x.id !== s.id) } })}><CloseIcon size={14} /></button>
                    </div>
                    <span className="flex items-center gap-1.5 text-[13px] text-slate-strong"><Ico size={14} aria-hidden />{t(`reminders.${s.channel}`)}</span>
                    <LabelledSelect label={t('reminders.when')} value={kind} onValueChange={(v) => setStep(s.id, { offsetDays: v === 'on' ? 0 : v === 'before' ? -Math.max(1, Math.abs(s.offsetDays)) : Math.max(1, Math.abs(s.offsetDays)) })}
                      options={[{ value: 'before', label: t('reminders.before') }, { value: 'on', label: t('reminders.on') }, { value: 'after', label: t('reminders.after') }]} />
                    {kind !== 'on' && (
                      <Labelled label={t('reminders.days')}>{(id) => <YouInput id={id} inputMode="numeric" value={String(Math.abs(s.offsetDays))} onChange={(e) => { const n = Math.min(kind === 'before' ? 60 : 180, Number(e.target.value.replace(/\D/g, '')) || 0); setStep(s.id, { offsetDays: kind === 'before' ? -n : n }); }} />}</Labelled>
                    )}
                    <LabelledSelect label={t('reminders.channel')} value={s.channel} onValueChange={(v) => setStep(s.id, { channel: v as Step['channel'] })} options={[{ value: 'whatsapp', label: t('reminders.whatsapp') }, { value: 'email', label: t('reminders.email') }]} />
                  </div>
                );
              })}
            </div>
            {!schedule.steps.length && <p className="m-0 text-md text-slate-strong">{t('reminders.none')}</p>}
            <button type="button" className="inline-flex h-8 w-fit items-center gap-1.5 border-0 bg-transparent p-0 text-md font-semibold text-jade-link disabled:opacity-50" disabled={schedule.steps.length >= 12} onClick={() => patch({ schedule: { ...schedule, steps: [...schedule.steps, { id: newId(), offsetDays: 3, channel: 'email' }] } })}><PlusIcon size={14} strokeWidth={2} aria-hidden />{t('reminders.add')}</button>
            <LabelledSelect label={t('reminders.sendAt')} value={String(schedule.sendHour)} onValueChange={(v) => patch({ schedule: { ...schedule, sendHour: Number(v) } })} options={HOURS.map((h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} />
            <span className="text-[13px] leading-normal text-slate">{t('reminders.template')}</span>
            <button type="button" className={`${relBtn} w-fit`} disabled={submitTpl.isPending} onClick={() => submitTpl.mutate(undefined)}>{t('reminders.submit')}</button>
            {submitMsg.map((m, i) => <span key={i} role={m.ok ? 'status' : 'alert'} className={`text-[13px] leading-normal ${m.ok ? 'text-slate' : 'text-status-critical-text'}`}>{m.text}</span>)}
          </SettingsBlock>
        </SettingsCard>
        <SaveBar dirty={dirty} saving={save.isPending} summary={ti('summary')} onSave={() => { if (valid) save.mutate(undefined); }} onDiscard={() => setDraft(JSON.parse(base) as Draft)} />
      </>
    );
  }
  return (
    <SettingsPage wide title={t('title')} description={ti('description')} aside={isAdmin && draft ? <Preview days={termDays} /> : undefined}>
      {body}
    </SettingsPage>
  );
}
