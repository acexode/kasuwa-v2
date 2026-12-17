export type LinkStat = { url: string; clicks: number; uniqueClickers: number };
export type MapLink = { position: number; url: string; clicks: number; uniqueClickers: number; /** Share of delivered recipients who clicked this link. */ clickRatePct: number | null; /** Share of all unique clickers on this campaign. */ shareOfClickersPct: number | null };

const HREF = /<a\b[^>]*?\shref=(["'])(.*?)\1/gi;

/** Trackable links in document order (the same ones the tracker rewrites: http(s), not the unsubscribe link), de-duplicated by URL. */
export function linksInOrder(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(HREF)) {
    const url = m[2]!.replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(url) || url.includes('/unsubscribe')) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/** Joins click stats onto the links as they appear in the mail. Links with no clicks still appear (that is the point of a map); clicked URLs no longer in the body are appended. */
export function buildClickMap(html: string, stats: LinkStat[], delivered: number, totalUniqueClickers: number): MapLink[] {
  const byUrl = new Map(stats.map((s) => [s.url, s]));
  const ordered = linksInOrder(html);
  for (const s of stats) if (!ordered.includes(s.url)) ordered.push(s.url);
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
  return ordered.map((url, i) => {
    const s = byUrl.get(url);
    return { position: i + 1, url, clicks: s?.clicks ?? 0, uniqueClickers: s?.uniqueClickers ?? 0, clickRatePct: pct(s?.uniqueClickers ?? 0, delivered), shareOfClickersPct: pct(s?.uniqueClickers ?? 0, totalUniqueClickers) };
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The campaign HTML with a small badge after each tracked link, for the click-map preview. Scripts are stripped: the result is shown in a sandboxed frame. */
export function annotateHtml(html: string, map: MapLink[]): string {
  const byUrl = new Map(map.map((l) => [l.url, l]));
  const clean = html.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  return clean.replace(/(<a\b[^>]*?\shref=(["'])(.*?)\2[^>]*>[\s\S]*?<\/a>)/gi, (whole, _a, _q, href: string) => {
    const l = byUrl.get(href.replace(/&amp;/g, '&'));
    if (!l) return whole;
    const label = `#${l.position}: ${l.uniqueClickers} ${l.uniqueClickers === 1 ? 'clicker' : 'clickers'}${l.clickRatePct !== null ? ` (${l.clickRatePct}%)` : ''}`;
    return `${whole}<span style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:8px;background:#1f2937;color:#fff;font:600 11px sans-serif;vertical-align:middle">${esc(label)}</span>`;
  });
}
