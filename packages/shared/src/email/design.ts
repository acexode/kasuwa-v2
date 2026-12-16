/**
 * The email designer's document model and its renderer. The web designer edits a `Design`; `renderDesign` turns it into email-safe
 * HTML (nested tables, inline styles, no scripts, no web fonts, no flexbox/grid) which is what gets stored and sent.
 *
 * Colours here are literal hex because email clients do not support CSS variables; they are the *recipient's* page, not the app UI.
 */
import { z } from 'zod';
import { DynamicRule, wrapDynamic } from './dynamic';

export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp', 'website'] as const;
const NETWORK_LABEL: Record<(typeof SOCIAL_NETWORKS)[number], string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp', website: 'Website' };

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const url = z.string().max(2000);
const align = z.enum(['left', 'center', 'right']);
const rule = DynamicRule.optional();

const Base = { id: z.string().min(1).max(40), rule };
export const LeafBlock = z.discriminatedUnion('type', [
  z.object({ ...Base, type: z.literal('text'), html: z.string().max(50_000), align: align.optional() }),
  z.object({ ...Base, type: z.literal('image'), src: url, alt: z.string().max(300).default(''), href: url.optional(), width: z.number().int().min(16).max(1200).optional(), align: align.optional() }),
  z.object({ ...Base, type: z.literal('button'), label: z.string().max(120), href: url, background: hex.default('#0B6E4F'), color: hex.default('#FFFFFF'), align: align.optional() }),
  z.object({ ...Base, type: z.literal('divider'), color: hex.default('#D9DEE3') }),
  z.object({ ...Base, type: z.literal('spacer'), height: z.number().int().min(4).max(200).default(24) }),
  z.object({ ...Base, type: z.literal('social'), items: z.array(z.object({ network: z.enum(SOCIAL_NETWORKS), url })).max(8), align: align.optional() }),
  z.object({ ...Base, type: z.literal('footer'), text: z.string().max(2000).default(''), unsubscribeLabel: z.string().max(80).default('Unsubscribe') }),
  /** Raw HTML (an imported email, or a hand-written snippet). Sanitised on render. */
  z.object({ ...Base, type: z.literal('html'), code: z.string().max(100_000) }),
]);
export type LeafBlock = z.infer<typeof LeafBlock>;

export const ColumnsBlock = z.object({ ...Base, type: z.literal('columns'), columns: z.array(z.array(LeafBlock).max(20)).min(2).max(3) });
export type ColumnsBlock = z.infer<typeof ColumnsBlock>;
export const Block = z.union([LeafBlock, ColumnsBlock]);
export type Block = LeafBlock | ColumnsBlock;
export type BlockType = Block['type'];

export const DesignSettings = z.object({
  width: z.number().int().min(320).max(700).default(600),
  background: hex.default('#F2F4F6'),
  contentBackground: hex.default('#FFFFFF'),
  textColor: hex.default('#1F2933'),
  linkColor: hex.default('#0B6E4F'),
  fontFamily: z.string().max(200).default('Arial, Helvetica, sans-serif'),
});
export type DesignSettings = z.infer<typeof DesignSettings>;

export const Design = z.object({ v: z.literal(1), settings: DesignSettings.default(DesignSettings.parse({})), blocks: z.array(Block).max(200) });
export type Design = z.infer<typeof Design>;

export const emptyDesign = (): Design => ({ v: 1, settings: DesignSettings.parse({}), blocks: [] });

let counter = 0;
export const newBlockId = (): string => `b${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** A fresh block of a type with sensible defaults (the palette's "drop" payload). */
export function newBlock<T extends BlockType>(type: T): Extract<Block, { type: T }> {
  return makeBlock(type) as Extract<Block, { type: T }>;
}

function makeBlock(type: BlockType): Block {
  const id = newBlockId();
  switch (type) {
    case 'text': return { id, type, html: '<p>Write your message here. Use {{person.name.firstName|there}} to greet people by name.</p>' };
    case 'image': return { id, type, src: '', alt: '' };
    case 'button': return { id, type, label: 'Click here', href: 'https://', background: '#0B6E4F', color: '#FFFFFF', align: 'center' };
    case 'divider': return { id, type, color: '#D9DEE3' };
    case 'spacer': return { id, type, height: 24 };
    case 'social': return { id, type, items: [{ network: 'facebook', url: 'https://' }, { network: 'instagram', url: 'https://' }], align: 'center' };
    case 'footer': return { id, type, text: 'Your company name, street address, city.', unsubscribeLabel: 'Unsubscribe' };
    case 'html': return { id, type, code: '' };
    case 'columns': return { id, type, columns: [[], []] };
  }
}

// ---- sanitising ------------------------------------------------------------------------------------------------------------

export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const TEXT_TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'a', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'span', 'blockquote']);
const SAFE_URL = /^(https?:|mailto:|tel:|#|\{\{)/i;

/** Keeps a small set of formatting tags; drops scripts, handlers, styles on arbitrary tags, and unsafe link schemes. */
export function sanitizeText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|form)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?([a-z][a-z0-9]*)\b([^>]*)>/gi, (m, tag: string, attrs: string) => {
      const t = tag.toLowerCase();
      if (!TEXT_TAGS.has(t)) return '';
      if (m.startsWith('</')) return `</${t}>`;
      if (t === 'a') {
        const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
        const h = (href?.[1] ?? href?.[2] ?? '').trim();
        return h && SAFE_URL.test(h) ? `<a href="${escapeHtml(h.replace(/&amp;/g, '&'))}">` : '<a>';
      }
      return t === 'br' ? '<br>' : `<${t}>`;
    });
}

/** For imported or hand-written HTML: removes what no mail client should run, keeps layout. */
export function sanitizeEmailHtml(html: string): string {
  return html
    .replace(/<(script|iframe|object|embed|form|style[^>]*expression)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(script|iframe|object|embed|form|base)\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '')
    .replace(/<(link|input|button\s+type="submit")\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(javascript|vbscript|data):[^"']*\2/gi, '$1=$2#$2');
}

// ---- rendering -----------------------------------------------------------------------------------------------------------------

type Ctx = { s: DesignSettings; inColumn: number | null };
const safeUrl = (u: string): string => (u && SAFE_URL.test(u.trim()) ? escapeHtml(u.trim().replace(/&amp;/g, '&')) : '#');
const alignOf = (a: 'left' | 'center' | 'right' | undefined, d: 'left' | 'center' | 'right' = 'left') => a ?? d;

function textStyle(s: DesignSettings): string {
  return `font-family:${s.fontFamily};font-size:16px;line-height:1.5;color:${s.textColor};`;
}

function renderLeaf(b: LeafBlock, c: Ctx): string {
  const { s } = c;
  const maxW = c.inColumn ? Math.floor((s.width - 48) / c.inColumn) : s.width - 48;
  switch (b.type) {
    case 'text': {
      const body = sanitizeText(b.html)
        .replace(/<p>/g, `<p style="margin:0 0 12px 0;">`)
        .replace(/<h1>/g, `<h1 style="margin:0 0 12px 0;font-size:26px;line-height:1.25;">`)
        .replace(/<h2>/g, `<h2 style="margin:0 0 12px 0;font-size:21px;line-height:1.3;">`)
        .replace(/<h3>/g, `<h3 style="margin:0 0 12px 0;font-size:17px;line-height:1.3;">`)
        .replace(/<(ul|ol)>/g, `<$1 style="margin:0 0 12px 20px;padding:0;">`)
        .replace(/<a href=/g, `<a style="color:${s.linkColor};" href=`);
      return `<tr><td align="${alignOf(b.align)}" style="padding:8px 24px;${textStyle(s)}text-align:${alignOf(b.align)};">${body}</td></tr>`;
    }
    case 'image': {
      if (!b.src) return '';
      const w = Math.min(b.width ?? maxW, maxW);
      const img = `<img src="${safeUrl(b.src)}" alt="${escapeHtml(b.alt)}" width="${w}" style="display:block;border:0;outline:none;text-decoration:none;width:${w}px;max-width:100%;height:auto;" />`;
      const inner = b.href ? `<a href="${safeUrl(b.href)}" style="text-decoration:none;">${img}</a>` : img;
      return `<tr><td align="${alignOf(b.align, 'center')}" style="padding:8px 24px;">${inner}</td></tr>`;
    }
    case 'button': {
      // Padding on the link plus a bgcolor cell: the cell colour is what Outlook (Word engine) shows, since it ignores padding on <a>.
      const a = `<a href="${safeUrl(b.href)}" style="display:inline-block;padding:12px 28px;background:${b.background};color:${b.color};font-family:${s.fontFamily};font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px;">${escapeHtml(b.label)}</a>`;
      return `<tr><td align="${alignOf(b.align, 'center')}" style="padding:12px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${b.background}" style="border-radius:6px;">${a}</td></tr></table></td></tr>`;
    }
    case 'divider':
      return `<tr><td style="padding:12px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${b.color};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>`;
    case 'spacer':
      return `<tr><td style="height:${b.height}px;line-height:${b.height}px;font-size:${Math.min(b.height, 16)}px;">&nbsp;</td></tr>`;
    case 'social': {
      const links = b.items.filter((i) => i.url).map((i) => `<a href="${safeUrl(i.url)}" style="display:inline-block;margin:0 6px;color:${s.linkColor};font-family:${s.fontFamily};font-size:14px;font-weight:bold;text-decoration:none;">${NETWORK_LABEL[i.network]}</a>`);
      return links.length ? `<tr><td align="${alignOf(b.align, 'center')}" style="padding:12px 24px;">${links.join('')}</td></tr>` : '';
    }
    case 'footer': {
      const text = escapeHtml(b.text).replace(/\n/g, '<br>');
      return `<tr><td align="center" style="padding:16px 24px;font-family:${s.fontFamily};font-size:12px;line-height:1.5;color:#6B7280;text-align:center;">${text}${text ? '<br>' : ''}<a href="{{unsubscribeUrl}}" style="color:#6B7280;text-decoration:underline;">${escapeHtml(b.unsubscribeLabel)}</a></td></tr>`;
    }
    case 'html':
      return `<tr><td style="padding:8px 24px;${textStyle(s)}">${sanitizeEmailHtml(b.code)}</td></tr>`;
  }
}

function renderBlock(b: Block, c: Ctx): string {
  if (b.type !== 'columns') return wrapDynamic(renderLeaf(b, c), b.rule);
  const n = b.columns.length;
  const w = Math.floor(100 / n);
  const cells = b.columns
    .map((col) => {
      const inner = col.map((x) => wrapDynamic(renderLeaf(x, { ...c, inColumn: n }), x.rule)).join('');
      return `<td class="k-col" width="${w}%" valign="top" style="width:${w}%;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table></td>`;
    })
    .join('');
  return wrapDynamic(`<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table></td></tr>`, b.rule);
}

/** One block as a standalone table (what the designer canvas shows for each block; dynamic-content markers included but invisible). */
export function renderBlockFragment(block: Block, settings: DesignSettings): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${renderBlock(block, { s: settings, inColumn: null })}</table>`;
}

/** Hidden first line mail apps show next to the subject. Padding characters stop the body text leaking into the preview. */
export function preheaderHtml(preheader: string): string {
  const text = escapeHtml(preheader.trim());
  return text ? `<div data-preheader="1" style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${text}${'&nbsp;&zwnj;'.repeat(60)}</div>` : '';
}

export function renderDesign(design: Design, opts: { preheader?: string; title?: string } = {}): string {
  const s = design.settings;
  const c: Ctx = { s, inColumn: null };
  const rows = design.blocks.map((b) => renderBlock(b, c)).join('\n');
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${escapeHtml(opts.title ?? '')}</title>
<style>@media only screen and (max-width:${s.width + 20}px){.k-wrap{width:100%!important}.k-col{display:block!important;width:100%!important}img{height:auto!important}}</style></head>
<body style="margin:0;padding:0;background:${s.background};">${preheaderHtml(opts.preheader ?? '')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.background}" style="background:${s.background};"><tr><td align="center" style="padding:16px 8px;">
<!--[if mso]><table role="presentation" width="${s.width}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="k-wrap" width="${s.width}" cellpadding="0" cellspacing="0" border="0" bgcolor="${s.contentBackground}" style="width:${s.width}px;max-width:100%;background:${s.contentBackground};">
${rows}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

/** Inserts or replaces the preheader of any email HTML (a pasted-in email has no design to render from). */
export function withPreheader(html: string, preheader: string): string {
  const cleaned = html.replace(/<div data-preheader="1"[\s\S]*?<\/div>/i, '');
  const p = preheaderHtml(preheader);
  if (!p) return cleaned;
  return /<body\b[^>]*>/i.test(cleaned) ? cleaned.replace(/(<body\b[^>]*>)/i, `$1${p}`) : p + cleaned;
}

/** True when the HTML has a link that goes to the unsubscribe merge field or an unsubscribe page. */
export const hasUnsubscribeLink = (html: string): boolean => /href=["'][^"']*(\{\{\s*unsubscribeUrl|\/unsubscribe)/i.test(html);
