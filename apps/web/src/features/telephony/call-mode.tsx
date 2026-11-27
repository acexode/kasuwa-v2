'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { EndCallIcon, HoldIcon, MuteIcon, RecordingIcon, TransferIcon, cn } from '@kasuwa/ui';
import { ScriptRunner } from '@/features/scripting/script-runner';
import { useFormat } from '@/lib/preferences';
import { post, useAct } from './hooks';
import type { ScreenPop } from './types';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate';
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/**
 * Call mode: what the agent sees while a call is live. The call itself runs in the dialler; this view shows the caller,
 * the script and the customer context that arrive with the screen pop, and ends the call through the telephony module.
 */
export function CallMode({ pop, onEnded }: { pop: ScreenPop; onEnded: () => void }) {
  const t = useTranslations('telephony.callMode');
  const f = useFormat();
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const hangup = useAct(() => post(`/telephony/calls/${pop.callId}/hangup`), { onDone: onEnded });
  const name = pop.contact?.name ?? t('unknownCaller');
  const script = pop.extras.script;
  const controls = [
    { Ic: MuteIcon, label: t('mute'), key: '⌥M' },
    { Ic: HoldIcon, label: t('hold'), key: '⌥H' },
    { Ic: TransferIcon, label: t('transfer'), key: '⌥T' },
    { Ic: RecordingIcon, label: t('recording'), key: '⌥R' },
  ];
  return (
    <>
      <section className="flex min-h-0 min-w-0 flex-col overflow-auto" aria-label={t('title')}>
        <div className="flex min-h-14 flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-ring px-4 py-2.5 pl-5">
          <span className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[9px] font-bold text-slate-strong">{initials(name)}</span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="m-0 whitespace-nowrap text-[15px] font-semibold">{name}</h2>
            <span className="whitespace-nowrap text-[12.5px] text-slate-strong">{pop.direction === 'INBOUND' ? t('inbound') : t('outbound')}{pop.number ? <> · <span className="tabular-nums">{pop.number}</span></> : null}</span>
          </div>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-3 border-b border-divider px-5 py-3">
          <span className={eyebrow}>{t('onCall')}</span>
          <span role="timer" className="font-mono text-[20px] font-semibold tabular-nums">{mmss(secs)}</span>
          <span className="flex-1" />
          {controls.map(({ Ic, label, key }) => (
            <button key={label} type="button" disabled title={`${label} · ${key} · ${t('inDialler')}`} className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-ring-control bg-surface px-2.5 text-[13px] font-medium text-ink opacity-60">
              <Ic size={14} aria-hidden />{label}<span className="font-mono text-[11px] text-slate">{key}</span>
            </button>
          ))}
          <button type="button" disabled={hangup.isPending} onClick={() => hangup.mutate(undefined)} title={`${t('endCall')} · ⌥E`} className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] bg-status-critical px-2.5 text-[13px] font-semibold text-fg-on-primary disabled:opacity-60">
            <EndCallIcon size={14} aria-hidden />{t('endCall')}<span className="font-mono text-[11px] font-medium opacity-70">⌥E</span>
          </button>
        </div>
        <div className="flex flex-col gap-2 px-5 py-4">
          {script ? (
            <>
              <span className={eyebrow}>{t('script', { name: script.name })}</span>
              <ScriptRunner callId={pop.callId} versionId={script.versionId} />
            </>
          ) : <p className="m-0 text-[13px] text-slate">{t('noScript')}</p>}
        </div>
      </section>
      <aside className="hidden min-h-0 flex-col overflow-auto border-l border-ring bg-surface lg:flex" aria-label={t('context')}>
        {pop.recentInteractions.length > 0 && (
          <section className="flex flex-col gap-1.5 border-b border-divider px-4 py-3">
            <span className={eyebrow}>{t('recent')}</span>
            {pop.recentInteractions.map((r, i) => <div key={i} className="flex min-h-[26px] items-center gap-2 text-[13px]"><span className="min-w-0 flex-1 truncate">{r.name}</span><span className="whitespace-nowrap text-[12px] text-slate">{f.relative(r.happenedAt)}</span></div>)}
          </section>
        )}
        {pop.openTickets.length > 0 && (
          <section className={cn('flex flex-col gap-1.5 px-4 py-3')}>
            <span className={eyebrow}>{t('openTickets')}</span>
            {pop.openTickets.map((k) => <div key={k.id} className="flex min-h-[26px] items-center gap-2 text-[13px]"><span className="min-w-0 flex-1 truncate">{k.subject}</span><span className="whitespace-nowrap text-[12px] text-slate">{k.status}</span></div>)}
          </section>
        )}
      </aside>
    </>
  );
}
