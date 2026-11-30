/**
 * Rewrites links to short-link URLs and appends an open pixel. `makeLink` returns the replacement URL
 * for a target (it persists the short link). Non-http links, anchors and unsubscribe links are left alone.
 */
export function instrumentHtml(
  html: string,
  opts: { trackClicks: boolean; pixelUrl?: string; makeLink: (target: string) => string },
): string {
  let out = html;
  if (opts.trackClicks) {
    out = out.replace(/(<a\b[^>]*?\shref=)(["'])(.*?)\2/gi, (m, pre: string, q: string, url: string) => {
      if (!/^https?:\/\//i.test(url) || url.includes('/unsubscribe')) return m;
      return `${pre}${q}${opts.makeLink(url.replace(/&amp;/g, '&'))}${q}`;
    });
  }
  if (opts.pixelUrl) {
    const pixel = `<img src="${opts.pixelUrl}" width="1" height="1" alt="" style="display:none" />`;
    out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, `${pixel}</body>`) : out + pixel;
  }
  return out;
}

const BOT_UA = /(googleimageproxy|bot|crawler|spider|preview|scanner|barracuda|proofpoint|mimecast|microsoft office|safelinks|headless|python-requests|curl\/|wget|go-http-client)/i;

/** Machine opens (security scanners, link previewers) are recorded but not counted. */
export function isBotUserAgent(ua: string | null | undefined): boolean {
  return !ua || BOT_UA.test(ua);
}
