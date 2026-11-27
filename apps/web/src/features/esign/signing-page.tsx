'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, Card, Checkbox, Field, Input, Skeleton } from '@kasuwa/ui';
import { api, API_BASE, ApiError } from '@/lib/api';

type SigningField = { id: string; type: 'SIGNATURE' | 'INITIALS' | 'DATE' | 'TEXT'; label: string | null; required: boolean };
type View = {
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
    <div className="flex flex-col gap-1">
      <canvas ref={ref} width={400} height={120} aria-label={label} className="h-30 w-full touch-none rounded-lg border border-border-strong bg-surface text-fg" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <Button size="sm" variant="ghost" onClick={clear}>{clearLabel}</Button>
    </div>
  );
}

/**
 * Public signing page. The token in the URL is the only credential. Flow: open (counts as a view) -> read the PDF ->
 * verify the emailed code (when required) -> sign or decline. A beacon reports reading time while the tab is visible.
 */
export function SigningPage({ token }: { token: string }) {
  const t = useTranslations('esign.sign');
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

  if (!view) return <main className="mx-auto max-w-2xl p-6">{error ? <Banner tone="danger" title={error} /> : <Skeleton className="h-64" />}</main>;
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
    const reason = window.prompt(t('declineReason')) ?? undefined;
    await api.post(`${base}/decline`, { reason });
    setDone('declined');
  });

  const needsCode = view.canSign && view.envelope.requireOtp && !view.otpVerified;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
      <header>
        <h1 className="text-xl font-semibold">{view.envelope.name}</h1>
        {view.envelope.message && <p className="mt-1 text-base text-fg-muted">{view.envelope.message}</p>}
        <p className="mt-1 text-sm text-fg-muted">{t('progress', { signed: view.progress.signed, total: view.progress.total })}</p>
      </header>
      {error && <Banner tone="danger" title={error} />}
      {done === 'signed' && <Banner tone="success" title={t('thanks')}>{t('thanksBody')}</Banner>}
      {done === 'declined' && <Banner tone="warning" title={t('declined')} />}
      {!done && !view.canSign && <Banner tone="info" title={t(`blocked.${view.blockedReason ?? 'unknown'}`)} />}
      <iframe title={t('document')} src={`${API_BASE}${base}/document`} className="h-[70vh] w-full rounded-lg border border-border" />
      {needsCode && !done && (
        <Card className="flex flex-col gap-3">
          <p className="text-base">{t('otpIntro', { email: view.signer.email })}</p>
          {codeSent && (
            <Field label={t('otpCode')}>{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}</Field>
          )}
          <div className="flex gap-2">
            <Button loading={busy} onClick={() => void sendCode()}>{codeSent ? t('otpResend') : t('otpSend')}</Button>
            {codeSent && <Button variant="primary" loading={busy} disabled={code.length !== 6} onClick={() => void verify()}>{t('otpVerify')}</Button>}
          </div>
        </Card>
      )}
      {view.canSign && !needsCode && !done && (
        <Card className="flex flex-col gap-4">
          {view.fields.some((f) => f.type === 'SIGNATURE' || f.type === 'INITIALS') && (
            <div className="flex flex-col gap-2">
              <div className="flex gap-2" role="tablist">
                {(['typed', 'drawn'] as const).map((m) => (
                  <Button key={m} size="sm" variant={mode === m ? 'primary' : 'secondary'} onClick={() => setMode(m)}>{t(`mode.${m}`)}</Button>
                ))}
              </div>
              {mode === 'typed' ? (
                <Field label={t('typedLabel')} error={Object.values(fieldErrors)[0]}>{(id) => <Input id={id} value={typed} maxLength={80} onChange={(e) => setTyped(e.target.value)} />}</Field>
              ) : (
                <SignaturePad label={t('drawLabel')} clearLabel={t('clear')} onChange={(png) => setSig(png ? { kind: 'drawn', imageDataUrl: png } : null)} />
              )}
              {mode === 'typed' && typed.trim() && <p className="font-serif text-2xl italic" aria-hidden>{typed}</p>}
            </div>
          )}
          {view.fields.filter((f) => f.type === 'TEXT').map((f) => (
            <Field key={f.id} label={f.label ?? t('textField')} error={fieldErrors[f.id]}>{(id) => <Input id={id} value={texts[f.id] ?? ''} onChange={(e) => setTexts((s) => ({ ...s, [f.id]: e.target.value }))} />}</Field>
          ))}
          <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} label={t('consent')} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" loading={busy} disabled={!consent || !sigValue} onClick={() => void submit()}>{t('sign')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => void decline()}>{t('decline')}</Button>
          </div>
        </Card>
      )}
    </main>
  );
}
