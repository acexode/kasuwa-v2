/** How a pasted video link is shown. Only https links are accepted, and only known players are embedded as frames. */
export type VideoEmbed = { kind: 'frame'; src: string; host: string } | { kind: 'file'; src: string; host: string } | { kind: 'link'; src: string; host: string };

export function videoEmbed(raw: string): VideoEmbed | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\./, '');
  const href = u.toString();
  if (host === 'youtu.be') { const id = u.pathname.slice(1).split('/')[0]; return id ? { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`, host: 'YouTube' } : { kind: 'link', src: href, host }; }
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const id = u.searchParams.get('v') ?? /^\/(?:embed|shorts)\/([^/]+)/.exec(u.pathname)?.[1];
    return id ? { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`, host: 'YouTube' } : { kind: 'link', src: href, host };
  }
  if (host === 'vimeo.com') { const id = /^\/(\d+)/.exec(u.pathname)?.[1]; return id ? { kind: 'frame', src: `https://player.vimeo.com/video/${id}`, host: 'Vimeo' } : { kind: 'link', src: href, host }; }
  if (host === 'loom.com') { const id = /^\/(?:share|embed)\/([a-f0-9]+)/i.exec(u.pathname)?.[1]; return id ? { kind: 'frame', src: `https://www.loom.com/embed/${id}`, host: 'Loom' } : { kind: 'link', src: href, host }; }
  if (/\.(mp4|webm)$/i.test(u.pathname)) return { kind: 'file', src: href, host };
  return { kind: 'link', src: href, host };
}
