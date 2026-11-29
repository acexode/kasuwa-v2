import { Fragment, type ReactNode } from 'react';

/**
 * Small markdown view for article bodies: headings, paragraphs, bold, italic, code, links, quotes and lists.
 * It builds React elements (never HTML strings), and only http(s), mailto and relative links stay clickable.
 */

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
  | { kind: 'code'; text: string };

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
