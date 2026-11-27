'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button } from '@kasuwa/ui';
import { API_BASE, getAccessToken, getTenant } from '@/lib/api';

/**
 * Plays a recording through the API (needs the RECORDING_PLAYBACK flag: a 403 is shown as a message). The audio is fetched as a
 * blob with the bearer token, and the server's watermark text is overlaid on the player; every play is audited server-side.
 */
export function RecordingPlayer({ callId }: { callId: string }) {
  const t = useTranslations('telephony.recording');
  const [url, setUrl] = useState<string | null>(null);
  const [mark, setMark] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef<string | null>(null);
  useEffect(() => () => { if (last.current) URL.revokeObjectURL(last.current); }, []);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/telephony/calls/${callId}/recording`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
      if (res.status === 403) throw new Error(t('forbidden'));
      if (!res.ok) throw new Error(t('unavailable'));
      setMark(decodeURIComponent(res.headers.get('x-recording-watermark') ?? ''));
      const next = URL.createObjectURL(await res.blob());
      if (last.current) URL.revokeObjectURL(last.current);
      last.current = next;
      setUrl(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {!url && <div><Button onClick={() => void load()} loading={busy}>{t('load')}</Button></div>}
      {error && <Banner tone="danger">{error}</Banner>}
      {url && (
        <div className="relative rounded border border-border p-2">
          <audio controls src={url} className="w-full" aria-label={t('player')} />
          <span data-testid="watermark" aria-hidden className="pointer-events-none absolute inset-0 flex select-none items-center justify-center text-sm text-fg-muted opacity-40">{mark}</span>
        </div>
      )}
    </div>
  );
}
