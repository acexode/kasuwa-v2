'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { EndCallIcon, HoldIcon, MuteIcon, RecordingIcon, TransferIcon, cn } from '@kasuwa/ui';
import { useSaveNote, type RichDoc } from '@/features/activities/api';
import { ScriptRunner } from '@/features/scripting/script-runner';
import { useMyCard } from '@/lib/member-profile';
import { useFormat } from '@/lib/preferences';
import { DispositionForm } from './disposition-form';
import { post, useAct } from './hooks';
import type { ScreenPop } from './types';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('');
const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate';
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const docOf = (text: string): RichDoc => ({ type: 'doc', content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) });

/** Live notes autosave to a note on the caller once the agent pauses typing. */
function LiveNotes({ pop }: { pop: ScreenPop }) {
  const t = useTranslations('telephony.callMode');
  const [text, setText] = useState('');
  const [saved, setSaved] = useState<Date | null>(null);
  const noteId = useRef<string | undefined>(undefined);
  const target = { object: 'person', id: pop.contact?.id ?? '' };
  const save = useSaveNote(target);
  useEffect(() => {
    if (!text.trim() || !pop.contact) return;
    const id = setTimeout(() => {
      save.mutate({ id: noteId.current, title: t('noteTitle', { name: pop.contact!.name }), body: docOf(text), targets: [target] }, {
        onSuccess: (r) => { noteId.current = r.data.id; setSaved(new Date()); },
      });
    }, 1500);
    return () => clearTimeout(id);
  }, [text]);
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2 border-t border-divider px-5 py-4">
      <div className="flex items-baseline gap-2">
        <span className={eyebrow}>{t('liveNotes')}</span>
        {saved && <span className="text-[12px] text-slate">{t('autosaved', { time: saved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) })}</span>}
      </div>
      <textarea
        aria-label={t('liveNotes')}
        value={text}
        disabled={!pop.contact}
        onChange={(e) => setText(e.target.value)}
        className="min-h-40 flex-1 resize-none rounded-[8px] bg-transparent p-3 text-[14px] leading-[1.55] shadow-[inset_0_0_0_1.5px_var(--k-jade)] outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:shadow-[inset_0_0_0_1px_var(--k-ring-control)]"
      />
    </section>
  );
}

/**
 * Call mode: what the agent sees while a call is live. The call itself runs in the dialler; this view shows the caller,
 * the script and the customer context that arrive with the screen pop, and ends the call through the telephony module.
 */
export function CallMode({ pop, onEnded }: { pop: ScreenPop; onEnded: (talkSecs: number) => void }) {
  const t = useTranslations('telephony.callMode');
  const f = useFormat();
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const hangup = useAct(() => post(`/telephony/calls/${pop.callId}/hangup`), { onDone: () => onEnded(secs) });
  const me = useMyCard();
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
        <div className="flex flex-none flex-col gap-3 px-5 pb-3.5 pt-3.5">
          <div className="flex items-start gap-4">
            <span className="mt-1 inline-flex size-9 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[12px] font-bold text-slate-strong">{initials(name)}</span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="m-0 text-[22px] font-semibold leading-[1.2] tracking-[-0.02em]">{name}</h2>
              {me?.pronunciation && <span className="text-[12.5px] text-slate">{t('yourName', { guide: me.pronunciation })}</span>}
              <span className="text-[13px] text-slate-strong">{pop.direction === 'INBOUND' ? t('inbound') : t('outbound')}{pop.number ? <> · <span className="tabular-nums">{pop.number}</span></> : null}</span>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-1.5 rounded-full bg-live" /><span className={cn(eyebrow, 'text-jade-text')}>{t('onCall')}</span></span>
              <span role="timer" className="font-mono text-[32px] font-medium leading-none tabular-nums">{mmss(secs)}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {controls.map(({ Ic, label, key }) => (
              <button key={label} type="button" disabled title={`${label} · ${key} · ${t('inDialler')}`} className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-ring-control bg-surface px-3 text-[14px] font-medium text-ink opacity-70">
                <Ic size={16} aria-hidden />{label}<span className="font-mono text-[11px] text-slate">{key}</span>
              </button>
            ))}
          </div>
          <div>
            <button type="button" disabled={hangup.isPending} onClick={() => hangup.mutate(undefined)} title={`${t('endCall')} · ⌥E`} className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-status-critical px-3.5 text-[14px] font-semibold text-fg-on-primary disabled:opacity-60">
              <EndCallIcon size={16} aria-hidden />{t('endCall')}<span className="font-mono text-[11px] font-medium opacity-70">⌥E</span>
            </button>
          </div>
        </div>
        <section className="flex flex-none flex-col gap-2 border-t border-divider px-5 py-4">
          {script ? (
            <>
              <span className={eyebrow}>{t('script', { name: script.name })}</span>
              <ScriptRunner callId={pop.callId} versionId={script.versionId} />
            </>
          ) : <p className="m-0 text-[13px] text-slate">{t('noScript')}</p>}
        </section>
        <LiveNotes pop={pop} />
      </section>
      <aside className="hidden min-h-0 flex-col overflow-auto border-l border-ring bg-surface lg:flex" aria-label={t('context')}>
        <div className="flex items-center gap-2.5 border-b border-divider px-4 pb-3 pt-3.5">
          <span className="inline-flex size-9 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[12px] font-bold text-slate-strong">{initials(name)}</span>
          <div className="flex min-w-0 flex-col"><span className="truncate text-[15px] font-semibold">{name}</span>{pop.contact && <span className="text-[12.5px] text-slate">{[pop.contact.jobTitle, pop.contact.companyName].filter(Boolean).join(' · ')}</span>}</div>
        </div>
        <section className="flex flex-col gap-1.5 border-b border-divider px-4 py-3">
          <span className={eyebrow}>{t('openTickets')}</span>
          {pop.openTickets.length ? pop.openTickets.map((k) => <div key={k.id} className="flex min-h-[26px] items-center gap-2 text-[13px]"><span className="min-w-0 flex-1 truncate">{k.subject}</span><span className="whitespace-nowrap text-[12px] text-slate">{k.status}</span></div>) : <span className="text-[13px] text-slate">{t('noOpen')}</span>}
        </section>
        {pop.recentInteractions.length > 0 && (
          <section className="flex flex-col gap-1.5 border-b border-divider px-4 py-3">
            <span className={eyebrow}>{t('recent')}</span>
            {pop.recentInteractions.map((r, i) => <div key={i} className="flex min-h-[26px] items-center gap-2 text-[13px]"><span className="min-w-0 flex-1 truncate">{r.name}</span><span className="whitespace-nowrap text-[12px] text-slate">{f.relative(r.happenedAt)}</span></div>)}
          </section>
        )}
      </aside>
    </>
  );
}

/** After the call: the wrap-up pane (disposition, summary, follow-up) in the same layout as call mode. */
export function WrapUp({ pop, talkSecs, endedAt, onDone }: { pop: ScreenPop; talkSecs: number; endedAt: Date; onDone: () => void }) {
  const t = useTranslations('telephony.callMode');
  const name = pop.contact?.name ?? t('unknownCaller');
  return (
    <>
      <section className="flex min-h-0 min-w-0 flex-col overflow-auto" aria-label={t('wrapUp')}>
        <div className="flex flex-none items-start gap-4 px-5 pb-3.5 pt-3.5">
          <span className="mt-1 inline-flex size-9 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[12px] font-bold text-slate-strong">{initials(name)}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 text-[22px] font-semibold leading-[1.2] tracking-[-0.02em]">{name}</h2>
            <span className="text-[13px] text-slate-strong">{t('callEnded', { time: endedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }), talk: mmss(talkSecs) })}{pop.number ? <> · <span className="tabular-nums">{pop.number}</span></> : null}</span>
          </div>
        </div>
        <div className="border-t border-divider px-5 py-4"><DispositionForm callId={pop.callId} onSaved={onDone} /></div>
      </section>
      <aside className="hidden min-h-0 border-l border-ring bg-surface lg:block" aria-label={t('context')} />
    </>
  );
}
