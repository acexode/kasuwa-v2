'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, GlobeTimezoneIcon, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BrandTile, legalOf, PublicFrame } from '@/features/public/public-frame';

type Page = { title: string; description: string | null; durationMinutes: number; timeZone: string; questions?: { id: string; label: string; required: boolean }[]; askPhone?: boolean };
type Slot = { start: string; end: string };
type Step = 'date' | 'time' | 'details' | 'done';

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const humanize = (slug: string) => slug.split(/[-_]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
const dayBtn = 'flex h-[42px] items-center justify-center rounded-lg text-[14.5px] tabular-nums';
const slotBtn = 'h-12 w-full rounded-[10px] text-[15px] font-semibold tabular-nums';
const primaryBtn = 'h-12 rounded-xl bg-[var(--t-brand)] text-[15px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50';
const field = 'h-12 w-full rounded-[10px] border border-[var(--k-ring-control)] bg-surface px-3.5 text-[15px] font-normal text-ink outline-none focus-visible:border-[var(--t-brand)] focus-visible:ring-2 focus-visible:ring-[var(--t-brand-edge)]';

/** Public booking page: no session; the guest picks a slot in their own time zone. */
export function PublicBooking({ tenant, slug }: { tenant: string; slug: string }) {
  const t = useTranslations('calendar.public');
  const tl = useTranslations('common.publicLegal');
  const [page, setPage] = useState<Page | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState<Step>('date');
  const [day, setDay] = useState<Date | null>(null);
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const [busy, setBusy] = useState(false);
  const base = `/public/booking/${encodeURIComponent(tenant)}/${encodeURIComponent(slug)}`;
  const [brand, setBrand] = useState<{ name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } | null>(null);
  const tenantName = brand?.name ?? humanize(tenant);
  const zone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const timeFmt = useMemo(() => userDateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }), []);
  const longDay = useMemo(() => userDateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), []);
  const shortWhen = useMemo(() => userDateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), []);

  // The workspace's real name and logo; the slug-derived name stays until (or unless) it loads.
  useEffect(() => {
    api.get<{ data: { name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } }>(`/public/branding/${encodeURIComponent(tenant)}`).then((r) => setBrand(r.data)).catch(() => undefined);
  }, [tenant]);

  useEffect(() => {
    void (async () => {
      try {
        setPage((await api.get<{ data: Page }>(base)).data);
        const s = (await api.get<{ data: Slot[] }>(`${base}/slots`)).data;
        setSlots(s);
        if (s[0]) { const f = new Date(s[0].start); setMonth(new Date(f.getFullYear(), f.getMonth(), 1)); }
      } catch {
        setError(t('notFound'));
      }
    })();
  }, [base, t]);

  const byDay = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of slots) { const k = dayKey(new Date(s.start)); m.set(k, [...(m.get(k) ?? []), s]); }
    return m;
  }, [slots]);

  const book = async () => {
    setBusy(true);
    try {
      await api.post(`${base}/book`, { name: form.name, email: form.email, ...(page?.askPhone && form.phone.trim() ? { phone: form.phone.trim() } : {}), startsAt: chosen, answers: (page?.questions ?? []).map((q) => ({ questionId: q.id, answer: answers[q.id] ?? '' })) });
      setStep('done');
    } catch (e) {
      setError((e as { status?: number }).status === 409 ? t('taken') : t('failed'));
      setChosen(null);
      setStep(day ? 'time' : 'date');
      setSlots((await api.get<{ data: Slot[] }>(`${base}/slots`)).data);
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <header className="flex h-14 flex-none items-center gap-2.5 border-b border-ring px-4 md:hidden">
      <BrandTile name={tenantName} logoUrl={brand?.logoUrl} /><span className="text-[15px] font-semibold">{tenantName}</span>
    </header>
  );
  if (error && !page) return <PublicFrame poweredBy={t('poweredBy')}>{header}<p className="p-10 text-center text-slate-strong">{error}</p></PublicFrame>;
  if (!page) return <PublicFrame poweredBy={t('poweredBy')}>{header}<div className="p-4"><Skeleton className="h-40" /></div></PublicFrame>;

  const daySlots = day ? byDay.get(dayKey(day)) ?? [] : [];
  const chosenSlot = slots.find((s) => s.start === chosen);
  const summary = (
    <div className="rounded-xl bg-[var(--t-brand-tint)] px-3.5 py-3 text-[13.5px] text-[var(--t-brand-deep)]">
      <div className="font-semibold">{page.title} · {t('minutes', { minutes: page.durationMinutes })}</div>
      {chosenSlot && <div className="mt-0.5">{shortWhen.format(new Date(chosenSlot.start))}, {timeFmt.format(new Date(chosenSlot.start))} – {timeFmt.format(new Date(chosenSlot.end))}</div>}
    </div>
  );
  const zoneRow = <p className="inline-flex items-center gap-1.5 text-[13.5px] text-slate-strong"><GlobeTimezoneIcon size={15} aria-hidden />{t('timesIn', { zone })}</p>;

  // Monday-first month grid; outlined days have free times.
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const weekdays = Array.from({ length: 7 }, (_, i) => userDateTimeFormat(undefined, { weekday: 'short' }).format(new Date(2024, 0, 1 + i)).slice(0, 2));
  const calendar = (
    <section className="flex flex-col gap-2.5" aria-label={t('calendar')}>
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-semibold">{userDateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</span>
        <span className="flex gap-1">
          {([['prev', -1, ChevronLeftIcon], ['next', 1, ChevronRightIcon]] as const).map(([k, d, Icon]) => (
            <button key={k} type="button" aria-label={t(k)} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + d, 1))} className="flex size-9 items-center justify-center rounded-lg border border-[var(--k-ring-control)] bg-surface text-slate-strong"><Icon size={16} strokeWidth={2} aria-hidden /></button>
          ))}
        </span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate">{weekdays.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const d = new Date(month.getFullYear(), month.getMonth(), i + 1);
          const on = day !== null && dayKey(day) === dayKey(d);
          if (!byDay.has(dayKey(d))) return <span key={i} className={`${dayBtn} text-slate`}>{i + 1}</span>;
          return (
            <button key={i} type="button" aria-pressed={on} onClick={() => { setDay(d); setChosen(null); setStep('time'); }} className={`${dayBtn} font-semibold ${on ? 'bg-[var(--t-brand)] text-[var(--t-brand-ink)]' : 'text-[var(--t-brand-deep)] shadow-[inset_0_0_0_1px_var(--t-brand-edge)]'}`}>{i + 1}</button>
          );
        })}
      </div>
    </section>
  );
  const times = (
    <section className="flex flex-col gap-3.5" aria-label={t('slots')}>
      {day && <h2 className="hidden text-[15px] font-semibold md:block">{longDay.format(day)}</h2>}
      <h2 className="text-[22px] font-semibold tracking-[-0.01em] md:hidden">{t('pickTime')}</h2>
      {zoneRow}
      <ul className="grid grid-cols-2 gap-2 md:grid-cols-1">
        {daySlots.map((s) => (
          <li key={s.start}><button type="button" aria-pressed={chosen === s.start} onClick={() => setChosen(s.start)} className={`${slotBtn} ${chosen === s.start ? 'bg-[var(--t-brand)] text-[var(--t-brand-ink)]' : 'border border-[var(--t-brand-edge)] bg-surface text-[var(--t-brand-deep)]'}`}>{timeFmt.format(new Date(s.start))}</button></li>
        ))}
      </ul>
      {!slots.length && <p className="text-sm text-slate-strong">{t('noSlots')}</p>}
      {chosen && <button type="button" onClick={() => setStep('details')} className={primaryBtn}>{t('continueWith', { time: timeFmt.format(new Date(chosen)) })}</button>}
    </section>
  );
  const details = (
    <section className="flex flex-col gap-4">
      {summary}
      <label className="flex flex-col gap-1.5 text-[13px] font-semibold">{t('name')}<input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      {page?.askPhone ? <label className="flex flex-col gap-1.5 text-[13px] font-semibold">{t('phone')}<input className={field} type="tel" autoComplete="tel" placeholder="+234 801 234 5678" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /><span className="text-xs font-normal text-slate">{t('phoneHint')}</span></label> : null}
      <label className="flex flex-col gap-1.5 text-[13px] font-semibold">{t('email')}<input className={field} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      {(page?.questions ?? []).map((q) => (
        <label key={q.id} className="flex flex-col gap-1.5 text-[13px] font-semibold">{q.label}{q.required ? ' *' : ''}<input className={field} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} /></label>
      ))}
      <button type="button" disabled={busy || !form.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) || (page?.questions ?? []).some((q) => q.required && !(answers[q.id] ?? '').trim())} onClick={() => void book()} className={primaryBtn}>{t('book')}</button>
    </section>
  );
  const done = (
    <section className="flex flex-col gap-4" role="status">
      <span className="flex size-12 items-center justify-center rounded-full bg-[var(--t-brand-tint)] text-[var(--t-brand-deep)]"><CheckIcon size={22} strokeWidth={2.2} aria-hidden /></span>
      <div><h2 className="text-[22px] font-semibold tracking-[-0.01em]">{t('youreBooked')}</h2><p className="mt-1 text-[14.5px] leading-[1.55] text-slate-strong">{t('confirmed')}</p></div>
      {summary}
    </section>
  );

  return (
    <PublicFrame poweredBy={t('poweredBy')} wide={step === 'date' || step === 'time'} legal={legalOf(brand, { privacy: tl('privacy'), terms: tl('terms') })}>
      {header}
      <div className="flex flex-1 flex-col md:flex-row">
        <aside className="hidden flex-col gap-3 p-7 md:flex md:w-[300px] md:border-e md:border-ring">
          <span className="flex items-center gap-2.5"><BrandTile name={tenantName} logoUrl={brand?.logoUrl} /><span className="text-[15px] font-semibold">{tenantName}</span></span>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em]">{page.title}</h1>
          <p className="inline-flex items-center gap-1.5 text-[13.5px] text-slate-strong"><ClockIcon size={15} aria-hidden />{t('minutes', { minutes: page.durationMinutes })}</p>
          {page.description && <p className="text-[14px] leading-[1.6] text-slate-strong">{page.description}</p>}
        </aside>
        <div className="flex flex-1 flex-col gap-[18px] px-4 py-5 md:p-7">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {step === 'date' && (
            <div className="flex flex-col gap-1.5 md:hidden">
              <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{page.title}</h1>
              <span className="inline-flex items-center gap-1.5 text-[13.5px] text-slate-strong"><ClockIcon size={15} aria-hidden />{t('minutes', { minutes: page.durationMinutes })}</span>
              {page.description && <p className="text-[13.5px] text-slate-strong">{page.description}</p>}
            </div>
          )}
          {step === 'time' && day && <button type="button" onClick={() => setStep('date')} className="inline-flex items-center gap-1.5 self-start text-[13.5px] text-slate-strong md:hidden"><ChevronLeftIcon size={14} aria-hidden />{longDay.format(day)}</button>}
          {step === 'done' ? done : step === 'details' ? details : (
            <div className="flex flex-1 flex-col gap-5 md:flex-row md:gap-6">
              <div className={`${step === 'date' ? 'flex' : 'hidden md:flex'} flex-1 flex-col gap-3`}>{calendar}{step === 'date' && <div className="md:hidden">{zoneRow}</div>}</div>
              {(step === 'time' || day) && <div className={`${step === 'time' ? 'block' : 'hidden md:block'} md:w-[240px]`}>{times}</div>}
            </div>
          )}
        </div>
      </div>
    </PublicFrame>
  );
}
