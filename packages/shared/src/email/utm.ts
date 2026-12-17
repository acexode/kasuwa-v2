import { z } from 'zod';

export const UtmSettings = z.object({
  enabled: z.boolean().default(false),
  source: z.string().max(80).default('kasuwa'),
  medium: z.string().max(80).default('email'),
  /** Empty means "use the campaign name". */
  campaign: z.string().max(120).default(''),
  term: z.string().max(80).optional(),
  content: z.string().max(80).optional(),
});
export type UtmSettings = z.infer<typeof UtmSettings>;

export const slugify = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 80);

/**
 * Adds utm_* parameters to every web link. Links that already carry a `utm_source` are left alone (the author tagged them on purpose),
 * and so are unsubscribe links, anchors, mailto/tel and merge-field-only links. Run before click tracking so reports see the tagged URL.
 */
export function tagUtm(html: string, utm: UtmSettings, campaignName: string): string {
  if (!utm.enabled) return html;
  const params: [string, string][] = [['utm_source', utm.source], ['utm_medium', utm.medium], ['utm_campaign', utm.campaign.trim() || slugify(campaignName)]];
  if (utm.term) params.push(['utm_term', utm.term]);
  if (utm.content) params.push(['utm_content', utm.content]);
  const query = params.filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return html.replace(/(<a\b[^>]*?\shref=)(["'])(.*?)\2/gi, (m, pre: string, q: string, url: string) => {
    if (!/^https?:\/\//i.test(url) || url.includes('/unsubscribe') || /[?&]utm_source=/i.test(url)) return m;
    const hash = url.indexOf('#');
    const base = hash === -1 ? url : url.slice(0, hash);
    const frag = hash === -1 ? '' : url.slice(hash);
    const sep = base.includes('?') ? (/[?&]$/.test(base) ? '' : '&amp;') : '?';
    return `${pre}${q}${base}${sep}${query.replace(/&/g, '&amp;')}${frag}${q}`;
  });
}
