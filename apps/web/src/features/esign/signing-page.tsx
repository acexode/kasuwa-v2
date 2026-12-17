'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Checkbox, Skeleton } from '@kasuwa/ui';
import { api, API_BASE, ApiError } from '@/lib/api';
import { BrandTile, legalOf, PublicFrame } from '@/features/public/public-frame';
import { usePrompt } from '@/shell/confirm';

type SigningField = { id: string; type: 'SIGNATURE' | 'INITIALS' | 'DATE' | 'TEXT'; label: string | null; required: boolean };
type View = {
  workspace?: { name: string; logoUrl: string | null; privacyPolicyUrl?: string | null; termsUrl?: string | null } | null;
  envelope: { name: string; message: string | null; status: string; requireOtp: boolean; isProposal: boolean };
  signer: { name: string; email: string; status: string };
  canSign: boolean; blockedReason: string | null; otpVerified: boolean; fields: SigningField[];
  progress: { signed: number; total: number };
};
export type SignatureValue = { kind: 'typed'; text: string } | { kind: 'drawn'; imageDataUrl: string };

const BEACON_SECONDS = 15;
const today = () => new Date().toISOString().slice(0, 10);

/** Freehand signature pad. Exports a small PNG (the API rejects anything over 60 KB). */
export function SignaturePad({ onChange, label, clearLabel }: { onChange: (png: string | null) => void; label: string; clearLabel: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const inked = useRef(false);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 400, y: ((e.clientY - r.top) / r.height) * 120 };
  };
  const down = (e: React.PointerEvent) => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    drawing.current = true;
    ref.current!.setPointerCapture?.(e.pointerId);
    const p = pos(e);
    c.beginPath();
    c.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent) => {
    const c = ref.current?.getContext('2d');
    if (!drawing.current || !c) return;
    const p = pos(e);
    c.lineWidth = 2.5;
    c.lineCap = 'round';
    c.strokeStyle = getComputedStyle(ref.current!).color;
    c.lineTo(p.x, p.y);
    c.stroke();
    inked.current = true;
  };
  const up = () => {
    drawing.current = false;
    if (inked.current) onChange(ref.current!.toDataURL('image/png'));
  };
  const clear = () => {
    ref.current?.getContext('2d')?.clearRect(0, 0, 400, 120);
    inked.current = false;
    onChange(null);
  };
  return (
    <div className="relative h-[150px] rounded-[10px] bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
      <canvas ref={ref} width={400} height={120} aria-label={label} className="h-full w-full touch-none rounded-[10px] text-ink" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <span aria-hidden className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-dashed border-[var(--k-ring-control)]" />
      <button type="button" onClick={clear} className="absolute right-2.5 top-2 text-[13px] font-semibold text-[var(--t-brand)]">{clearLabel}</button>
    </div>
  );
}

/**
 * Public signing page. The token in the URL is the only credential. Flow: open (counts as a view) -> read the PDF ->
 * verify the emailed code (when required) -> sign or decline. A beacon reports reading time while the tab is visible.
 */
export function SigningPage({ token }: { token: string }) {
  const t = useTranslations('esign.sign');
  const tl = useTranslations('common.publicLegal');
  const prompt = usePrompt();
  const base = `/public/sign/${encodeURIComponent(token)}`;
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'signed' | 'declined' | null>(null);
  const [sig, setSig] = useState<SignatureValue | null>(null);
  const [mode, setMode] = useState<'typed' | 'drawn'>('typed');
  const [typed, setTyped] = useState('');
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const v = (await api.get<{ data: View }>(base)).data;
      setView(v);
      setTyped((x) => x || v.signer.name);
    } catch {
      setError(t('invalid'));
    }
  }, [base, t]);
  useEffect(() => void load(), [load]);

  const active = !!view?.canSign && !done;
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') void api.post(`${base}/track`, { seconds: BEACON_SECONDS }).catch(() => undefined); }, BEACON_SECONDS * 1000);
    return () => clearInterval(id);
  }, [active, base]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError) {
        setFieldErrors(e.fieldErrors);
        setError(e.detail ?? e.title);
      } else setError(t('network'));
    } finally {
      setBusy(false);
    }
  };

  if (!view) return <PublicFrame poweredBy={t('poweredBy')}><div className="p-4">{error ? <Banner tone="danger" title={error} /> : <Skeleton className="h-64" />}</div></PublicFrame>;
  const sigValue: SignatureValue | null = mode === 'typed' ? (typed.trim() ? { kind: 'typed', text: typed.trim() } : null) : sig?.kind === 'drawn' ? sig : null;

  const submit = () => run(async () => {
    const values: Record<string, unknown> = {};
    for (const f of view.fields) {
      if (f.type === 'SIGNATURE' || f.type === 'INITIALS') values[f.id] = sigValue ?? undefined;
      else if (f.type === 'DATE') values[f.id] = { kind: 'date', text: today() };
      else if (texts[f.id]?.trim()) values[f.id] = { kind: 'text', text: texts[f.id]!.trim() };
    }
    await api.post(`${base}/sign`, { values, consent });
    setDone('signed');
  });

  const sendCode = () => run(async () => { await api.post(`${base}/otp`); setCodeSent(true); });
  const verify = () => run(async () => { await api.post(`${base}/otp/verify`, { code }); await load(); });
  const decline = () => run(async () => {
    const reason = await prompt({ title: t('decline'), label: t('declineReason'), confirmLabel: t('decline'), optional: true });
    if (reason === null) return; // dialog dismissed: stay on the page
    await api.post(`${base}/decline`, { reason: reason || undefined });
    setDone('declined');
  });

  const needsCode = view.canSign && view.envelope.requireOtp && !view.otpVerified;
  const sheet = view.canSign && !needsCode && !done;
  const primary = 'flex h-12 w-full items-center justify-center rounded-xl bg-[var(--t-brand)] text-[15.5px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50';
  const input = 'h-12 w-full rounded-[10px] border border-[var(--k-ring-control)] bg-surface px-3.5 text-[15px] text-ink outline-none focus-visible:border-[var(--t-brand)] focus-visible:ring-2 focus-visible:ring-[var(--t-brand-edge)]';
  return (
    <PublicFrame poweredBy={t('poweredBy')} wide legal={legalOf(view.workspace, { privacy: tl('privacy'), terms: tl('terms') })}>
      <header className="flex h-14 flex-none items-center gap-2.5 border-b border-ring px-4">
        <BrandTile name={view.workspace?.name ?? view.envelope.name} logoUrl={view.workspace?.logoUrl} />
        <span className="flex min-w-0 flex-col"><span className="truncate text-[14.5px] font-semibold">{view.envelope.name}</span><span className="text-xs text-slate">{t('progress', { signed: view.progress.signed, total: view.progress.total })}</span></span>
      </header>
      <div className="flex flex-1 flex-col gap-3.5 bg-surface-sunken p-3.5">
        {view.envelope.message && <p className="text-[13.5px] text-slate-strong">{view.envelope.message}</p>}
        {error && <Banner tone="danger" title={error} />}
        {done === 'signed' && <Banner tone="success" title={t('thanks')}>{t('thanksBody')}</Banner>}
        {done === 'declined' && <Banner tone="warning" title={t('declined')} />}
        {!done && !view.canSign && <Banner tone="info" title={t(`blocked.${view.blockedReason ?? 'unknown'}`)} />}
        <iframe title={t('document')} src={`${API_BASE}${base}/document`} className="h-[70vh] w-full rounded bg-surface ring-1 ring-ring" />
      </div>
      {needsCode && !done && (
        <section className="flex flex-col gap-3.5 border-t border-ring bg-surface px-4 pb-4 pt-3.5">
          <p className="text-[15px] text-slate-strong">{t('otpIntro', { email: view.signer.email })}</p>
          {codeSent && (
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold">{t('otpCode')}<input className={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
          )}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void sendCode()} className="h-12 flex-1 rounded-xl border border-[var(--k-ring-control)] bg-surface text-[15px] font-semibold">{codeSent ? t('otpResend') : t('otpSend')}</button>
            {codeSent && <button type="button" disabled={busy || code.length !== 6} onClick={() => void verify()} className={`${primary} flex-1`}>{t('otpVerify')}</button>}
          </div>
        </section>
      )}
      {sheet && (
        <section className="flex flex-col gap-3.5 rounded-t-2xl border-t border-ring bg-surface px-4 pb-[18px] pt-2.5 shadow-[0_-8px_24px_rgba(11,18,32,0.08)]">
          <span aria-hidden className="h-1 w-9 self-center rounded-sm bg-[var(--k-ring-control)]" />
          {view.fields.some((f) => f.type === 'SIGNATURE' || f.type === 'INITIALS') && (
            <div className="flex flex-col gap-3">
              <h2 className="text-base font-semibold">{t('addSignature')}</h2>
              <div className="flex gap-1 rounded-[10px] bg-[var(--k-divider)] p-1" role="tablist">
                {(['drawn', 'typed'] as const).map((m) => (
                  <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`h-9 flex-1 rounded-lg text-sm ${mode === m ? 'bg-surface font-semibold shadow-[0_0_0_1px_var(--k-ring)]' : 'text-slate-strong'}`}>{t(`mode.${m}`)}</button>
                ))}
              </div>
              {mode === 'typed' ? (
                <>
                  <label className="flex flex-col gap-1.5 text-[13px] font-semibold">{t('typedLabel')}<input className={input} value={typed} maxLength={80} onChange={(e) => setTyped(e.target.value)} /></label>
                  {Object.values(fieldErrors)[0] && <p className="text-sm text-danger">{Object.values(fieldErrors)[0]}</p>}
                  {typed.trim() && <p className="font-serif text-2xl italic" aria-hidden>{typed}</p>}
                </>
              ) : (
                <SignaturePad label={t('drawLabel')} clearLabel={t('clear')} onChange={(png) => setSig(png ? { kind: 'drawn', imageDataUrl: png } : null)} />
              )}
            </div>
          )}
          {view.fields.filter((f) => f.type === 'TEXT').map((f) => (
            <label key={f.id} className="flex flex-col gap-1.5 text-[13px] font-semibold">{f.label ?? t('textField')}<input className={input} value={texts[f.id] ?? ''} onChange={(e) => setTexts((s) => ({ ...s, [f.id]: e.target.value }))} />{fieldErrors[f.id] && <span className="text-sm font-normal text-danger">{fieldErrors[f.id]}</span>}</label>
          ))}
          <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} label={t('consent')} />
          <button type="button" disabled={busy || !consent || !sigValue} onClick={() => void submit()} className={primary}>{t('sign')}</button>
          <button type="button" disabled={busy} onClick={() => void decline()} className="text-[13.5px] font-semibold text-[var(--t-brand)]">{t('decline')}</button>
        </section>
      )}
    </PublicFrame>
  );
}
