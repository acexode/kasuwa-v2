/** QA review queue: pure helpers that turn a call's transcript, survey answer and stored flags into the flags a reviewer sees. */

export type FlagKind = 'notice_not_played' | 'id_check_skipped' | 'low_csat' | 'long_silence' | 'supervisor_request' | 'review_requested' | 'random_sample' | 'sampled';
export type FlagSeverity = 'critical' | 'warning' | 'info';
/** `evidence` is set on flags raised from a transcript: the expected line and the closest line heard. */
export type CallFlag = { kind: FlagKind; severity: FlagSeverity; atMs: number | null; value: number | null; evidence?: Record<string, unknown> | null };
export type TranscriptLine = { speaker: 'agent' | 'customer'; text: string; atMs?: number };

/** A gap between two lines at least this long counts as a long silence. */
export const LONG_SILENCE_MS = 30_000;
/** A CSAT answer at or below this counts as low (1-5 scale). */
export const LOW_CSAT = 2;

const RANK: Record<FlagSeverity, number> = { critical: 0, warning: 1, info: 2 };
export const flagRank = (f: Pick<CallFlag, 'severity'>): number => RANK[f.severity];

/** Pure: flags that can be read off the call itself. `gapStartMs` is where the longest silence began. */
export function deriveFlags(lines: TranscriptLine[], csat: number | null, silenceMs: number = LONG_SILENCE_MS): CallFlag[] {
  const out: CallFlag[] = [];
  const timed = lines.filter((l): l is TranscriptLine & { atMs: number } => typeof l.atMs === 'number').sort((a, b) => a.atMs - b.atMs);
  let best: { at: number; gap: number } | null = null;
  for (let i = 1; i < timed.length; i++) {
    const gap = timed[i]!.atMs - timed[i - 1]!.atMs;
    if (gap >= silenceMs && (!best || gap > best.gap)) best = { at: timed[i - 1]!.atMs, gap };
  }
  if (best) out.push({ kind: 'long_silence', severity: 'warning', atMs: best.at, value: Math.round(best.gap / 1000) });
  const ask = lines.find((l) => l.speaker === 'customer' && /\b(supervisor|manager|team lead)\b/i.test(l.text));
  if (ask) out.push({ kind: 'supervisor_request', severity: 'warning', atMs: ask.atMs ?? null, value: null });
  if (csat !== null && csat <= LOW_CSAT) out.push({ kind: 'low_csat', severity: 'critical', atMs: null, value: csat });
  return out;
}

export function orderFlags(flags: CallFlag[]): CallFlag[] {
  return [...flags].sort((a, b) => flagRank(a) - flagRank(b));
}

/** Short call reference shown in the queue ("CL-8F2A"): the first four characters of the call id. */
export const callRef = (id: string): string => `CL-${id.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
