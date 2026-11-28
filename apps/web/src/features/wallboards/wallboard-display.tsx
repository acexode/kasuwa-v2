'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Banner, Skeleton } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useWallboard, type AgentState, type Snapshot } from './use-wallboard';

const STATES: AgentState[] = ['ON_CALL', 'WRAP_UP', 'AVAILABLE', 'DIALING', 'OFFLINE'];
const DOT: Record<AgentState, string> = {
  AVAILABLE: 'bg-transparent shadow-[inset_0_0_0_3px_var(--k-status-available)]', ON_CALL: 'bg-status-oncall', WRAP_UP: 'bg-status-wrap', DIALING: 'bg-chart-2', OFFLINE: 'bg-status-offline-dot',
};

const fmtSeconds = (s: number | null) => (s === null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const fmtPct = (p: number | null) => (p === null ? '—' : `${p}%`);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`;

type Tone = 'warn' | 'crit' | undefined;
const TONE: Record<NonNullable<Tone>, { text: string; rule: string }> = { warn: { text: 'text-champagne', rule: 'border-champagne' }, crit: { text: 'text-chart-crit', rule: 'border-chart-crit' } };

/** One headline number for the wall: a coloured rule, a label, a very large figure and one line of context. */
function Headline({ label, value, note, tone, testId, ring, big }: { label: string; value: string; note?: ReactNode; tone?: Tone; testId: string; ring?: boolean; big: boolean }) {
  return (
    <div className={`relative flex flex-col gap-1.5 border-t-4 pt-5 ${tone ? TONE[tone].rule : 'border-chart-grid'}`} data-testid={testId}>
      {ring && <span aria-hidden className="pointer-events-none absolute -inset-x-[18px] -top-2.5 -bottom-2.5 rounded-[18px] shadow-[0_0_0_3px_var(--k-chart-crit)]" />}
      <span className="text-[28px] font-medium text-slate">{label}</span>
      <span className={`leading-[0.95] font-semibold tracking-[-0.04em] tabular-nums ${big ? 'text-[140px]' : 'text-[84px]'} ${tone ? TONE[tone].text : 'text-ink'}`}>{value}</span>
      {note && <span className="text-[26px] text-slate">{note}</span>}
    </div>
  );
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

/** The wall layout, drawn for a 1920 by 1080 screen. */
export function WallboardView({ s }: { s: Snapshot }) {
  const t = useTranslations('wallboards');
  const now = useNow(1000);
  const w = new Set(s.board.widgets);
  const available = s.agents.byState.AVAILABLE ?? 0;
  const loggedIn = s.agents.total - (s.agents.byState.OFFLINE ?? 0);
  const slow = s.callsWaiting > 0 && s.longestWaitSeconds > 60;
  const tiles = [
    w.has('sla') && { k: 'sla', node: (big: boolean) => <Headline big={big} testId="tile-sla" label={t('sla')} value={fmtPct(s.slaPercent)} tone={s.slaPercent !== null && s.slaPercent < 80 ? 'warn' : undefined} note={t('answeredToday', { n: s.answeredToday, total: s.callsToday })} /> },
    w.has('waiting') && { k: 'waiting', node: (big: boolean) => <Headline big={big} testId="tile-waiting" label={t('waiting')} value={String(s.callsWaiting)} note={t('waitingNote')} /> },
    w.has('waiting') && { k: 'longest', node: (big: boolean) => <Headline big={big} testId="tile-longest" label={t('longest')} value={clock(s.longestWaitSeconds)} tone={slow ? 'crit' : undefined} ring={slow} note={slow ? <span className="font-semibold text-chart-crit">● {t('slow')}</span> : undefined} /> },
    w.has('asa') && { k: 'asa', node: (big: boolean) => <Headline big={big} testId="tile-asa" label={t('asa')} value={fmtSeconds(s.asaSeconds)} /> },
    w.has('aht') && { k: 'aht', node: (big: boolean) => <Headline big={big} testId="tile-aht" label={t('aht')} value={fmtSeconds(s.ahtSeconds)} /> },
    w.has('abandon') && { k: 'abandon', node: (big: boolean) => <Headline big={big} testId="tile-abandon" label={t('abandon')} value={fmtPct(s.abandonPercent)} tone={(s.abandonPercent ?? 0) > 5 ? 'crit' : undefined} /> },
    w.has('agents') && { k: 'avail', node: (big: boolean) => <Headline big={big} testId="tile-agents" label={t('availableAgents')} value={String(available)} note={t('loggedIn', { n: loggedIn })} /> },
  ].filter(Boolean) as { k: string; node: (big: boolean) => ReactNode }[];
  const big = tiles.length <= 4;
  return (
    <div className="flex flex-col gap-9">
      {tiles.length > 0 && <div className={`grid ${big ? "gap-14" : "gap-10"}`} style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>{tiles.map((x) => <div key={x.k}>{x.node(big)}</div>)}</div>}
      {w.has('agents') && (
        <section aria-label={t('agents')} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-7 text-[26px] text-slate">
            {STATES.map((st) => (
              <span key={st} data-testid={`count-${st}`} className="inline-flex items-center gap-2.5">
                <span aria-hidden className={`size-[18px] rounded-full ${DOT[st]}`} />{t(`state.${st}`)} <strong className="font-semibold text-ink">{s.agents.byState[st] ?? 0}</strong>
              </span>
            ))}
          </div>
          <ul className="grid grid-cols-7 gap-x-6">
            {s.agents.list.slice(0, 42).map((a) => (
              <li key={a.externalAgentId} className="flex h-[38px] items-center gap-3 text-[22px]">
                <span aria-hidden className={`size-[14px] flex-none rounded-full ${DOT[a.state]}`} />
                <span className="min-w-0 flex-1 truncate">{a.name ?? a.externalAgentId}</span>
                <span className="font-mono text-[20px] text-slate tabular-nums">{a.since ? clock((now - Date.parse(a.since)) / 1000) : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Fits the 1920 by 1080 wall to whatever screen it is shown on. */
function useFit() {
  const [k, setK] = useState(1);
  useEffect(() => {
    const fit = () => setK(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return k;
}

export function WallboardDisplayPage({ id }: { id: string }) {
  const t = useTranslations('wallboards');
  const { snapshot, mode, error } = useWallboard(id);
  const k = useFit();
  const now = useNow(10_000);
  const time = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <div data-theme="dark" className="fixed inset-0 z-overlay overflow-hidden bg-canvas text-ink">
      <BreadcrumbSlot><span className="font-medium">{snapshot?.board.name ?? t('title')}</span></BreadcrumbSlot>
      <div className="origin-top-left px-16 py-10" style={{ width: 1920, height: 1080, transform: `scale(${k})` }}>
        <div className="mb-9 flex items-baseline gap-6">
          <h1 className="text-[34px] font-semibold tracking-[-0.01em]">{snapshot?.board.name ?? t('title')}</h1>
          {snapshot && <span className="text-[26px] text-slate">{t('agentsCount', { n: snapshot.agents.total })}</span>}
          <span className="ml-auto text-[34px] font-medium text-slate tabular-nums">{time}</span>
        </div>
        {error && <Banner tone="warning">{t('offline')}</Banner>}
        {!snapshot ? <Skeleton className="h-48" /> : <WallboardView s={snapshot} />}
        {snapshot && (
          <p className="absolute bottom-3 left-16 text-sm text-slate">
            {t('source', { source: snapshot.source })} · {mode === 'sse' ? t('live') : t('polling')}
            {Object.values(snapshot.coverage).includes('unavailable') ? ` · ${t('partial')}` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
