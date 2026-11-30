'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE, getAccessToken, getTenant } from '@/lib/api';

export type Channel = 'both' | 'customer' | 'agent';
export type AudioState = 'idle' | 'loading' | 'ready' | 'forbidden' | 'unavailable';

/** Bars in the waveform strip. */
export const BARS = 52;

/** Pure: `bars` peak heights from 0 to 1 from the samples of one channel (or an average of two). */
export function peaksOf(samples: ArrayLike<number>, bars = BARS): number[] {
  const out: number[] = [];
  const size = Math.max(1, Math.floor(samples.length / bars));
  let top = 0;
  for (let b = 0; b < bars; b++) {
    let peak = 0;
    for (let i = b * size; i < Math.min(samples.length, (b + 1) * size); i++) peak = Math.max(peak, Math.abs(samples[i]!));
    out.push(peak);
    top = Math.max(top, peak);
  }
  return top > 0 ? out.map((p) => p / top) : out;
}

type Ctx = { ctx: AudioContext; splitter: ChannelSplitterNode; merger: ChannelMergerNode };

/**
 * Plays one call's recording for a reviewer. The recording is fetched on the first play, not when the call is picked, because the
 * platform audits every play. Agent and customer are assumed to be the left and right channels of a stereo recording.
 */
export function useReviewAudio(callId: string | undefined, hasRecording: boolean) {
  const [state, setState] = useState<AudioState>('idle');
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ms, setMs] = useState(0);
  const [speed, setSpeedState] = useState(1);
  const [channel, setChannelState] = useState<Channel>('both');
  const [stereo, setStereo] = useState(false);
  const el = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const graph = useRef<Ctx | null>(null);
  const blob = useRef<Blob | null>(null);

  const teardown = useCallback(() => {
    el.current?.pause();
    el.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    void graph.current?.ctx.close().catch(() => undefined);
    graph.current = null;
    blob.current = null;
  }, []);

  useEffect(() => {
    teardown();
    setState('idle');
    setPeaks(null);
    setPlaying(false);
    setMs(0);
    setSpeedState(1);
    setChannelState('both');
    setStereo(false);
    return teardown;
  }, [callId, teardown]);

  const route = useCallback((mode: Channel) => {
    const g = graph.current;
    if (!g) return;
    g.splitter.disconnect();
    if (mode === 'both') { g.splitter.connect(g.merger, 0, 0); g.splitter.connect(g.merger, 1, 1); }
    else { const side = mode === 'agent' ? 0 : 1; g.splitter.connect(g.merger, side, 0); g.splitter.connect(g.merger, side, 1); }
  }, []);

  const fetchBlob = useCallback(async (): Promise<Blob | null> => {
    if (blob.current) return blob.current;
    const res = await fetch(`${API_BASE}/telephony/calls/${callId}/recording`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
    if (res.status === 403) { setState('forbidden'); return null; }
    if (!res.ok) { setState('unavailable'); return null; }
    blob.current = await res.blob();
    return blob.current;
  }, [callId]);

  const load = useCallback(async (): Promise<boolean> => {
    if (el.current) return true;
    if (!callId || !hasRecording) { setState('unavailable'); return false; }
    setState('loading');
    try {
      const b = await fetchBlob();
      if (!b) return false;
      const href = URL.createObjectURL(b);
      url.current = href;
      const a = new Audio(href);
      a.addEventListener('timeupdate', () => setMs(Math.round(a.currentTime * 1000)));
      a.addEventListener('ended', () => setPlaying(false));
      a.addEventListener('pause', () => setPlaying(false));
      a.addEventListener('play', () => setPlaying(true));
      el.current = a;
      try {
        const AC = window.AudioContext;
        const ctx = new AC();
        const decoded = await ctx.decodeAudioData(await b.arrayBuffer());
        const mix = decoded.numberOfChannels > 1
          ? Float32Array.from(decoded.getChannelData(0), (v, i) => (v + decoded.getChannelData(1)[i]!) / 2)
          : decoded.getChannelData(0);
        setPeaks(peaksOf(mix));
        if (decoded.numberOfChannels > 1) {
          const source = ctx.createMediaElementSource(a);
          const splitter = ctx.createChannelSplitter(2);
          const merger = ctx.createChannelMerger(2);
          source.connect(splitter);
          merger.connect(ctx.destination);
          graph.current = { ctx, splitter, merger };
          route('both');
          setStereo(true);
        } else {
          void ctx.close();
        }
      } catch {
        /* no waveform or channel split in this browser: plain playback still works */
      }
      setState('ready');
      return true;
    } catch {
      setState('unavailable');
      return false;
    }
  }, [callId, hasRecording, fetchBlob, route]);

  const play = useCallback(async () => {
    if (!(await load())) return;
    await graph.current?.ctx.resume();
    await el.current?.play().catch(() => undefined);
  }, [load]);
  const pause = useCallback(() => el.current?.pause(), []);
  const seek = useCallback(async (to: number) => {
    if (!(await load())) return;
    if (el.current) el.current.currentTime = to / 1000;
    setMs(to);
  }, [load]);
  const setSpeed = useCallback((s: number) => { setSpeedState(s); if (el.current) el.current.playbackRate = s; }, []);
  const setChannel = useCallback((c: Channel) => { setChannelState(c); route(c); }, [route]);
  const download = useCallback(async (name: string): Promise<boolean> => {
    const b = await fetchBlob();
    if (!b) return false;
    const href = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    return true;
  }, [fetchBlob]);

  return { state, peaks, playing, ms, speed, channel, stereo, play, pause, seek, setSpeed, setChannel, download, canPlay: hasRecording };
}
