'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EmptyState, Field, Input, PlusIcon, CloseIcon, Select, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useCommerceAction, useCommerceGet } from '@/features/catalog/commerce';
import { Crumbs, RelayHeader, RelayPage, SideCard, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { daysOf, TERM_CODES, termsFromDays, type TermCode } from './payment-terms';

type Step = { id: string; offsetDays: number; channel: 'whatsapp' | 'email' };
type Schedule = { enabled: boolean; sendHour: number; steps: Step[] };
type AutoSend = { enabled: boolean; channels: Step['channel'][] };
type Settings = { paymentTermsDays: number; invoiceReminders: Schedule; autoSendInvoices?: AutoSend };

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const newId = () => `step-${Math.random().toString(36).slice(2, 8)}`;
type Kind = 'before' | 'on' | 'after';
const kindOf = (o: number): Kind => (o < 0 ? 'before' : o === 0 ? 'on' : 'after');

/** Settings → Invoices: the default payment terms and the automatic reminder schedule. Admins only. */
export function SettingsInvoicesPage() {
  const t = useTranslations('invoiceSettings');
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('COMMERCE_ADMIN') ?? false;
  const settings = useCommerceGet<Settings>('/commerce/settings', isAdmin);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [autoSend, setAutoSend] = useState<AutoSend>({ enabled: false, channels: ['whatsapp', 'email'] });
  const [terms, setTerms] = useState<{ code: TermCode; custom: string } | null>(null);

  useEffect(() => {
    if (!settings.data) return;
    setSchedule(settings.data.invoiceReminders);
    if (settings.data.autoSendInvoices) setAutoSend(settings.data.autoSendInvoices);
    const tf = termsFromDays(settings.data.paymentTermsDays);
    setTerms({ code: tf.code, custom: tf.customDays });
  }, [settings.data]);

  const termDays = terms ? daysOf({ code: terms.code, customDays: terms.custom }) : null;
  const valid = (!autoSend.enabled || autoSend.channels.length > 0) && !!schedule && termDays !== null && schedule.steps.every((s) => Number.isInteger(s.offsetDays) && s.offsetDays >= -60 && s.offsetDays <= 180);
  const save = useCommerceAction(() => api.put('/commerce/settings', { paymentTermsDays: termDays, invoiceReminders: schedule, autoSendInvoices: autoSend }), { success: t('saved') });
  const setStep = (id: string, patch: Partial<Step>) => setSchedule((s) => (s ? { ...s, steps: s.steps.map((x) => (x.id === id ? { ...x, ...patch } : x)) } : s));
  const [submitMsg, setSubmitMsg] = useState<{ ok: boolean; text: string }[]>([]);
  const submitTpl = useCommerceAction(() => api.post<{ data: { language: string; ok: boolean; status?: string; error?: string }[] }>('/channels/templates/submit-standard', { name: 'invoice_reminder' }), {
    onDone: (r) => setSubmitMsg(r.data.length ? r.data.map((x) => ({ ok: x.ok, text: x.ok ? t('reminders.submitOk', { language: x.language.toUpperCase() }) : `${x.language.toUpperCase()}: ${x.error ?? ''}` })) : [{ ok: true, text: t('reminders.submitNone') }]),
  });
  const sorted = schedule ? [...schedule.steps].sort((a, b) => a.offsetDays - b.offsetDays) : [];

  return (
    <RelayPage>
      <Crumbs items={[t('crumb'), t('title')]} />
      <RelayHeader title={t('title')} subtitle={t('hint')} />
      {profile.isPending || (isAdmin && !schedule) ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <EmptyState title={t('adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('terms.title')}>
            <span className="text-[13px] leading-normal text-slate">{t('terms.hint')}</span>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('terms.default')}>{(id) => <Select id={id} value={terms?.code ?? 'NET_14'} onValueChange={(v) => setTerms((x) => ({ code: v as TermCode, custom: x?.custom ?? '' }))} options={TERM_CODES.map((c) => ({ value: c, label: t(`terms.${c}`) }))} />}</Field>
              {terms?.code === 'CUSTOM' && <div className="w-24"><Field label={t('terms.days')}>{(id) => <Input id={id} inputMode="numeric" value={terms.custom} onChange={(e) => setTerms({ code: 'CUSTOM', custom: e.target.value.replace(/\D/g, '').slice(0, 3) })} />}</Field></div>}
            </div>
          </SideCard>
          <SideCard title={t('autoSend.title')} action={<Switch aria-label={t('autoSend.enabled')} checked={autoSend.enabled} onCheckedChange={(c) => setAutoSend({ ...autoSend, enabled: c })} />}>
            <span className="text-[13px] leading-normal text-slate">{t('autoSend.hint')}</span>
            {autoSend.enabled && (
              <div className="flex flex-wrap gap-4" role="group" aria-label={t('autoSend.channels')}>
                {(['whatsapp', 'email'] as const).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-md text-ink">
                    <input type="checkbox" checked={autoSend.channels.includes(c)} onChange={(e) => setAutoSend({ ...autoSend, channels: e.target.checked ? [...autoSend.channels, c] : autoSend.channels.filter((x) => x !== c) })} />
                    {t(`reminders.${c}`)}
                  </label>
                ))}
              </div>
            )}
          </SideCard>
          <SideCard title={t('reminders.title')} action={schedule && <Switch aria-label={t('reminders.enabled')} checked={schedule.enabled} onCheckedChange={(c) => setSchedule({ ...schedule, enabled: c })} />}>
            <span className="text-[13px] leading-normal text-slate">{t('reminders.hint')}</span>
            {schedule && (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label={t('reminders.sendAt')}>{(id) => <Select id={id} value={String(schedule.sendHour)} onValueChange={(v) => setSchedule({ ...schedule, sendHour: Number(v) })} options={HOURS.map((h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} />}</Field>
                </div>
                <div className="flex flex-col gap-2">
                  {sorted.map((s) => {
                    const kind = kindOf(s.offsetDays);
                    return (
                      <div key={s.id} className="flex flex-wrap items-end gap-3 border-b border-divider pb-3 last:border-b-0">
                        <Field label={t('reminders.when')}>{(id) => (
                          <Select id={id} value={kind} onValueChange={(v) => setStep(s.id, { offsetDays: v === 'on' ? 0 : v === 'before' ? -Math.max(1, Math.abs(s.offsetDays)) : Math.max(1, Math.abs(s.offsetDays)) })}
                            options={[{ value: 'before', label: t('reminders.before') }, { value: 'on', label: t('reminders.on') }, { value: 'after', label: t('reminders.after') }]} />
                        )}</Field>
                        {kind !== 'on' && (
                          <div className="w-24"><Field label={t('reminders.days')}>{(id) => <Input id={id} inputMode="numeric" value={String(Math.abs(s.offsetDays))} onChange={(e) => { const n = Math.min(kind === 'before' ? 60 : 180, Number(e.target.value.replace(/\D/g, '')) || 0); setStep(s.id, { offsetDays: kind === 'before' ? -n : n }); }} />}</Field></div>
                        )}
                        <Field label={t('reminders.channel')}>{(id) => <Select id={id} value={s.channel} onValueChange={(v) => setStep(s.id, { channel: v as Step['channel'] })} options={[{ value: 'whatsapp', label: t('reminders.whatsapp') }, { value: 'email', label: t('reminders.email') }]} />}</Field>
                        <button type="button" aria-label={t('reminders.remove')} title={t('reminders.remove')} className="mb-1 flex size-8 items-center justify-center rounded-[8px] text-slate hover:bg-surface-sunken" onClick={() => setSchedule({ ...schedule, steps: schedule.steps.filter((x) => x.id !== s.id) })}><CloseIcon size={14} /></button>
                      </div>
                    );
                  })}
                  {!schedule.steps.length && <p className="m-0 text-md text-slate-strong">{t('reminders.none')}</p>}
                </div>
                <button type="button" className="inline-flex h-8 w-fit items-center gap-1.5 text-md font-semibold text-jade-link disabled:opacity-50" disabled={schedule.steps.length >= 12} onClick={() => setSchedule({ ...schedule, steps: [...schedule.steps, { id: newId(), offsetDays: 3, channel: 'email' }] })}><PlusIcon size={14} strokeWidth={2} aria-hidden />{t('reminders.add')}</button>
                <span className="text-[13px] leading-normal text-slate">{t('reminders.template')}</span>
                <button type="button" className={`${relBtn} w-fit`} disabled={submitTpl.isPending} onClick={() => submitTpl.mutate(undefined)}>{t('reminders.submit')}</button>
                {submitMsg.map((m, i) => <span key={i} role={m.ok ? 'status' : 'alert'} className={`text-[13px] leading-normal ${m.ok ? 'text-slate' : 'text-danger'}`}>{m.text}</span>)}
              </>
            )}
          </SideCard>
          <div className="flex gap-2">
            <button type="button" className={relPrimary} disabled={!valid || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</button>
            <button type="button" className={relBtn} disabled={!settings.data} onClick={() => settings.refetch()}>{t('reset')}</button>
          </div>
        </div>
      )}
    </RelayPage>
  );
}
