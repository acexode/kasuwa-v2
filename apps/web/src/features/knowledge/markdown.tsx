import { Fragment, type ReactNode } from 'react';
import { videoEmbed } from './video-embed';

/**
 * Small markdown view for article bodies: headings, paragraphs, bold, italic, code, links, quotes and lists,
 * plus callouts (`> [!WARNING] ...`), images, GFM tables and video lines (`[video: caption](https://...)`).
 * It builds React elements (never HTML strings), and only http(s), mailto and relative links stay clickable.
 */

/** Image sources: https, or a path on this site (uploaded article images). */
export const safeImageSrc = (src: string): string | null => (/^(https:\/\/|\/(?!\/))/i.test(src) ? src : null);

const safeHref = (href: string): string | null => (/^(https?:\/\/|mailto:|\/)/i.test(href) ? href : null);

function inline(text: string, key = ''): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_|https?:\/\/[^\s<>)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${key}${i++}`;
    if (tok.startsWith('**')) out.push(<strong key={k} className="font-semibold">{inline(tok.slice(2, -2), `${k}-`)}</strong>);
    else if (tok.startsWith('`')) out.push(<code key={k} className="rounded-[4px] bg-surface-sunken px-1 py-px font-mono text-[0.9em]">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('[')) {
      const [, label, href] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok)!;
      const safe = safeHref(href!);
      out.push(safe ? <a key={k} href={safe} target="_blank" rel="noopener noreferrer" className="text-jade-link underline">{label}</a> : <Fragment key={k}>{label}</Fragment>);
    } else if (tok.startsWith('http')) out.push(<a key={k} href={tok} target="_blank" rel="noopener noreferrer" className="text-jade-link underline">{tok}</a>);
    else out.push(<em key={k}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block =
  | { kind: 'h'; level: 1 | 2 | 3; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'callout'; tone: 'warning' | 'note'; text: string }
  | { kind: 'img'; alt: string; src: string }
  | { kind: 'video'; title: string; src: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isRule = (line: string | undefined): boolean => !!line && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => { if (para.length) { blocks.push({ kind: 'p', text: para.join(' ') }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i]!);
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const callout = /^\s{0,3}>\s*\[!(WARNING|NOTE|INFO)\]\s*(.*)$/i.exec(line);
    if (callout) {
      flush();
      const text = [callout[2]!.trim()];
      while (i + 1 < lines.length && /^\s{0,3}>(?!\s*\[!)/.test(lines[i + 1]!)) text.push(lines[++i]!.replace(/^\s{0,3}>\s?/, '').trim());
      blocks.push({ kind: 'callout', tone: /^warning$/i.test(callout[1]!) ? 'warning' : 'note', text: text.filter(Boolean).join(' ') });
      continue;
    }
    const img = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(line);
    if (img) { flush(); blocks.push({ kind: 'img', alt: img[1]!, src: img[2]! }); continue; }
    const vid = /^\s*\[video:\s*([^\]]*)\]\((https:\/\/[^)\s]+)\)\s*$/i.exec(line);
    if (vid) { flush(); blocks.push({ kind: 'video', title: vid[1]!.trim(), src: vid[2]! }); continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && isRule(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i += 1;
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1]!)) rows.push(cells(lines[++i]!));
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (h) { flush(); blocks.push({ kind: 'h', level: h[1]!.length as 1 | 2 | 3, text: h[2]! }); }
    else if (line.startsWith('>')) { flush(); const prev = blocks.at(-1); const t = line.replace(/^>\s?/, ''); if (prev?.kind === 'quote') prev.text += ` ${t}`; else blocks.push({ kind: 'quote', text: t }); }
    else if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const prev = blocks.at(-1);
      const text = (ul ?? ol)![1]!;
      if (prev && prev.kind === kind) prev.items.push(text); else blocks.push({ kind, items: [text] });
    } else if (!line.trim()) flush();
    else para.push(line.trim());
  }
  flush();
  return blocks;
}

export function MarkdownView({ source, className = '' }: { source: string; className?: string }) {
  return (
    <div className={`flex flex-col gap-3 text-[15px] leading-[1.65] ${className}`}>
      {parseBlocks(source).map((b, i) => {
        if (b.kind === 'h') {
          const cls = b.level === 1 ? 'text-2xl font-semibold tracking-[-0.02em]' : b.level === 2 ? 'text-xl font-semibold tracking-[-0.01em]' : 'text-lg font-semibold';
          return <p key={i} role="heading" aria-level={b.level} className={`m-0 mt-2 ${cls}`}>{inline(b.text, `${i}-`)}</p>;
        }
        if (b.kind === 'callout') {
          const warn = b.tone === 'warning';
          return (
            <div key={i} role="note" className={`m-0 flex gap-3 rounded-[10px] px-4 py-3 text-[14px] leading-[1.6] text-ink ${warn ? 'bg-champagne-tint' : 'bg-jade-tint'}`}>
              <span className={`flex-none pt-[3px] ${warn ? 'text-champagne-text' : 'text-jade-text'}`} aria-hidden>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={warn ? 'M12 4 2.5 20h19zM12 10v4M12 17h.01' : 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8h.01M11 12h1v4h1'} />
                </svg>
              </span>
              <span className="min-w-0 flex-1">{inline(b.text, `${i}-`)}</span>
            </div>
          );
        }
        if (b.kind === 'img') {
          const src = safeImageSrc(b.src);
          return src ? <img key={i} src={src} alt={b.alt} loading="lazy" className="m-0 h-auto max-w-full rounded-[10px]" /> : null;
        }
        if (b.kind === 'video') {
          const v = videoEmbed(b.src);
          if (!v) return null;
          if (v.kind === 'frame') return <iframe key={i} src={v.src} title={b.title || v.host} loading="lazy" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" className="m-0 aspect-video w-full rounded-[10px] border-0 bg-surface-sunken" />;
          if (v.kind === 'file') return <video key={i} src={v.src} controls preload="metadata" aria-label={b.title || undefined} className="m-0 aspect-video w-full rounded-[10px] bg-surface-sunken" />;
          return <p key={i} className="m-0"><a href={v.src} target="_blank" rel="noopener noreferrer" className="text-jade-link underline">{b.title || v.src}</a></p>;
        }
        if (b.kind === 'table') {
          return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full border-collapse text-[14px] leading-[1.5]">
                <thead><tr>{b.head.map((c, j) => <th key={j} className="border border-ring-control bg-surface-sunken p-2 text-left font-semibold">{inline(c, `${i}-h${j}-`)}</th>)}</tr></thead>
                <tbody>{b.rows.map((r, j) => <tr key={j}>{b.head.map((_, k) => <td key={k} className="border border-ring-control p-2 align-top">{inline(r[k] ?? '', `${i}-${j}-${k}-`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (b.kind === 'quote') return <blockquote key={i} className="m-0 border-l-2 border-ring-control pl-3 text-slate-strong">{inline(b.text, `${i}-`)}</blockquote>;
        if (b.kind === 'code') return <pre key={i} className="m-0 overflow-x-auto rounded-[8px] bg-surface-sunken p-3 font-mono text-[13px] leading-normal">{b.text}</pre>;
        if (b.kind === 'ul' || b.kind === 'ol') {
          const List = b.kind;
          return <List key={i} className={`m-0 flex flex-col gap-1 pl-6 ${b.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}>{b.items.map((it, j) => <li key={j}>{inline(it, `${i}-${j}-`)}</li>)}</List>;
        }
        return <p key={i} className="m-0">{inline(b.text, `${i}-`)}</p>;
      })}
    </div>
  );
}

/** Applies a markdown action to a textarea's text and selection; returns the new text and where the selection should land. */
export type Format = 'bold' | 'italic' | 'code' | 'link' | 'h2' | 'h3' | 'ul' | 'ol' | 'quote';

export function applyFormat(text: string, start: number, end: number, fmt: Format): { text: string; start: number; end: number } {
  const sel = text.slice(start, end);
  const wrap = (open: string, close: string, placeholder: string) => {
    const inner = sel || placeholder;
    const next = text.slice(0, start) + open + inner + close + text.slice(end);
    return { text: next, start: start + open.length, end: start + open.length + inner.length };
  };
  if (fmt === 'bold') return wrap('**', '**', 'bold text');
  if (fmt === 'italic') return wrap('*', '*', 'italic text');
  if (fmt === 'code') return wrap('`', '`', 'code');
  if (fmt === 'link') {
    const label = sel || 'link text';
    const next = `${text.slice(0, start)}[${label}](https://)${text.slice(end)}`;
    const at = start + label.length + 3;
    return { text: next, start: at, end: at + 8 };
  }
  // Line formats: act on every line the selection touches.
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const toIdx = text.indexOf('\n', end);
  const to = toIdx === -1 ? text.length : toIdx;
  const prefix = fmt === 'h2' ? '## ' : fmt === 'h3' ? '### ' : fmt === 'quote' ? '> ' : '';
  const lines = text.slice(from, to).split('\n').map((l, i) => {
    const bare = l.replace(/^(#{1,3}\s+|>\s?|[-*]\s+|\d+[.)]\s+)/, '');
    return fmt === 'ul' ? `- ${bare}` : fmt === 'ol' ? `${i + 1}. ${bare}` : `${prefix}${bare}`;
  });
  const block = lines.join('\n');
  return { text: text.slice(0, from) + block + text.slice(to), start: from, end: from + block.length };
}
