const HEADER_PATTERNS: RegExp[] = [
  /^On .{5,200}wrote:\s*$/i,
  /^Le .{5,200}a [eé]crit\s*:\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}$/i,
  /^-{2,}\s*Forwarded message\s*-{2,}$/i,
  /^_{10,}$/,
];

/**
 * Removes quoted reply history from a plain-text body so threads show only the new text.
 * Handles "On <date>, X wrote:" (also wrapped over two lines), Outlook "From:" blocks,
 * "Original Message" separators and trailing "> " blocks.
 */
export function stripQuotedText(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const joined = i + 1 < lines.length ? `${line} ${lines[i + 1]!.trim()}` : line;
    const fromBlock = /^From:\s/i.test(line) && lines.slice(i + 1, i + 6).some((l) => /^(Sent|Date|To|Subject):/i.test(l.trim()));
    const wrapped = /^On /i.test(line) && HEADER_PATTERNS[0]!.test(joined);
    const trailingQuote = line.startsWith('>') && lines.slice(i).every((l) => l.trim() === '' || l.trim().startsWith('>'));
    if (fromBlock || wrapped || trailingQuote || HEADER_PATTERNS.some((r) => r.test(line))) {
      cut = i;
      break;
    }
  }
  return lines.slice(0, cut).join('\n').trimEnd();
}

/** HTML variant: drops common quote containers (gmail_quote, blockquote, outlook divRplyFwdMsg). */
export function stripQuotedHtml(html: string): string {
  const idx = html.search(/<div[^>]+class="[^"]*gmail_quote[^"]*"|<div[^>]+id="divRplyFwdMsg"|<blockquote/i);
  const out = idx > 0 ? html.slice(0, idx) : html;
  return out.trim();
}
