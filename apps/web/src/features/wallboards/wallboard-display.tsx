'use client';

import { useTranslations } from 'next-intl';
import { Banner, Skeleton } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useWallboard, type AgentState, type Snapshot } from './use-wallboard';

const STATES: AgentState[] = ['AVAILABLE', 'ON_CALL', 'WRAP_UP', 'DIALING', 'OFFLINE'];
const STATE_CLASS: Record<AgentState, string> = { AVAILABLE: 'bg-tag-green', ON_CALL: 'bg-tag-blue', WRAP_UP: 'bg-tag-amber', DIALING: 'bg-tag-purple', OFFLINE: 'bg-tag-gray' };

const fmtSeconds = (s: number | null) => (s === null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const fmtPct = (p: number | null) => (p === null ? '—' : `${p}%`);

function Tile({ label, value, tone, testId }: { label: string; value: string; tone?: 'danger'; testId: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4" data-testid={testId}>
      <div className="text-md text-fg-muted">{label}</div>
      <div className={`text-5xl font-bold tabular-nums ${tone === 'danger' ? 'text-danger' : ''}`}>{value}</div>
    </div>
  );
}

export function WallboardView({ s }: { s: Snapshot }) {
  const t = useTranslations('wallboards');
  const w = new Set(s.board.widgets);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {w.has('waiting') && <Tile testId="tile-waiting" label={t('waiting')} value={String(s.callsWaiting)} tone={s.callsWaiting > 0 && s.longestWaitSeconds > 60 ? 'danger' : undefined} />}
        {w.has('asa') && <Tile testId="tile-asa" label={t('asa')} value={fmtSeconds(s.asaSeconds)} />}
        {w.has('aht') && <Tile testId="tile-aht" label={t('aht')} value={fmtSeconds(s.ahtSeconds)} />}
        {w.has('sla') && <Tile testId="tile-sla" label={t('sla')} value={fmtPct(s.slaPercent)} />}
        {w.has('abandon') && <Tile testId="tile-abandon" label={t('abandon')} value={fmtPct(s.abandonPercent)} tone={(s.abandonPercent ?? 0) > 5 ? 'danger' : undefined} />}
      </div>
      {w.has('agents') && (
        <section className="rounded-lg border border-border bg-surface p-4" aria-label={t('agents')}>
          <div className="mb-3 flex flex-wrap gap-4 text-xl">
            {STATES.map((st) => <span key={st} data-testid={`count-${st}`}><span className={`mr-2 inline-block size-3 rounded-full ${STATE_CLASS[st]}`} />{t(`state.${st}`)} <strong>{s.agents.byState[st] ?? 0}</strong></span>)}
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {s.agents.list.map((a) => <li key={a.externalAgentId} className="flex items-center gap-2 text-lg"><span className={`size-3 rounded-full ${STATE_CLASS[a.state]}`} /><span className="truncate">{a.name ?? a.externalAgentId}</span><span className="ml-auto text-fg-muted">{t(`state.${a.state}`)}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export function WallboardDisplayPage({ id }: { id: string }) {
  const t = useTranslations('wallboards');
  const { snapshot, mode, error } = useWallboard(id);
  return (
    <div className="flex flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{snapshot?.board.name ?? t('title')}</span></BreadcrumbSlot>
      <h1 className="text-3xl font-semibold">{snapshot?.board.name ?? t('title')}</h1>
      {error && <Banner tone="warning">{t('offline')}</Banner>}
      {!snapshot ? <Skeleton className="h-48" /> : <WallboardView s={snapshot} />}
      {snapshot && (
        <p className="text-sm text-fg-muted">
          {t('source', { source: snapshot.source })} · {mode === 'sse' ? t('live') : t('polling')}
          {Object.values(snapshot.coverage).includes('unavailable') ? ` · ${t('partial')}` : ''}
        </p>
      )}
    </div>
  );
}
