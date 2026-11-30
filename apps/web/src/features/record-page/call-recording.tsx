'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { PauseIcon, PlayIcon, SpinnerIcon, cn } from '@kasuwa/ui';
import { useRecordingBlob } from '@/features/telephony/recording-player';

const BARS = 30;

/** Pure: stable bar heights (6 to 24px) from the call id, so a recording looks the same every time it is drawn. */
export function waveform(seed: string, count = BARS): number[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return Array.from({ length: count }, () => {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    return 6 + ((h >>> 16) % 19);
  });
}

/** Pure: seconds as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The recording of a call, played inline in the timeline: a play button, the waveform (click or use the arrow keys to move) and the
 * elapsed time. The audio is only fetched when the person presses play, through the same audited endpoint as the Calls page.
 */
export function CallRecording({ callId, seconds }: { callId: string; seconds: number | null }) {
  const t = useTranslations('contact360.recording');
  const { url, mark, failure, busy, load } = useRecordingBlob(callId);
  const audio = useRef<HTMLAudioElement>(null);
  const wantPlay = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(seconds ?? 0);
  const bars = waveform(callId);
  const done = length > 0 ? Math.min(1, now / length) : 0;

  useEffect(() => {
    if (url && wantPlay.current) { wantPlay.current = false; void audio.current?.play().catch(() => setPlaying(false)); }
  }, [url]);

  const toggle = async () => {
    if (!url) { wantPlay.current = true; await load(); return; }
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  };
  const seek = (to: number) => {
    const a = audio.current;
    if (!a || !length) return;
    a.currentTime = Math.max(0, Math.min(length, to));
    setNow(a.currentTime);
  };
  const onClickBars = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - box.left) / box.width) * length);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); seek(now + 5); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); seek(now - 5); }
  };
  const error = failure === 'forbidden' ? t('forbidden') : failure ? t('unavailable') : null;

  return (
    <div className="flex flex-col gap-1" data-testid="call-recording">
      <div className="flex items-center gap-3 rounded-[10px] bg-surface-sunken px-3 py-2">
        <button
          type="button" onClick={() => void toggle()} disabled={busy} aria-label={busy ? t('loading') : playing ? t('pause') : t('play')}
          className="grid size-8 flex-none place-items-center rounded-full bg-surface text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60"
        >
          {busy ? <SpinnerIcon size={14} className="animate-spin" aria-hidden /> : playing ? <PauseIcon size={14} aria-hidden /> : <PlayIcon size={14} aria-hidden />}
        </button>
        <div
          role="slider" tabIndex={url ? 0 : -1} aria-label={t('seek')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(now)} aria-valuetext={t('progress', { played: clock(now), total: clock(length) })}
          onClick={url ? onClickBars : undefined} onKeyDown={url ? onKey : undefined} title={mark || undefined}
          className={cn('flex h-6 min-w-0 flex-1 items-center gap-0.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-focus', url && 'cursor-pointer')}
        >
          {bars.map((h, i) => <span key={i} className={cn('w-[3px] flex-none rounded-[2px]', i / bars.length < done ? 'bg-jade' : 'bg-ring-control')} style={{ height: h }} />)}
        </div>
        <span className="flex-none font-mono text-[12px] text-slate tabular-nums">{t('progress', { played: clock(now), total: clock(length) })}</span>
        {url && (
          <audio
            ref={audio} src={url} preload="metadata" aria-label={t('player')} className="hidden"
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setNow(0); }}
            onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); }}
          />
        )}
      </div>
      {mark && <span data-testid="watermark" className="px-1 text-[11px] text-slate">{mark}</span>}
      {error && <span role="alert" className="px-1 text-[12px] text-status-critical-text">{error}</span>}
    </div>
  );
}
