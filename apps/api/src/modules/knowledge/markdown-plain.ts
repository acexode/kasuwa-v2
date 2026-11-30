/**
 * Plain-text view of an article body for the answer bot and embeddings: callout markers become "Warning:" / "Note:",
 * images drop to their alt text, video lines keep their caption, and table rows read as "a | b | c".
 * Article bodies stay markdown; this only decides what a model sees.
 */
export function markdownToPlain(md: string): string {
  const out: string[] = [];
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    let line = raw;
    const callout = /^>\s*\[!(WARNING|NOTE|INFO)\]\s*(.*)$/i.exec(line);
    if (callout) { out.push(`${/^warning$/i.test(callout[1]!) ? 'Warning' : 'Note'}: ${callout[2]!}`.trim()); continue; }
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) continue;
    if (/^\s*\|.*\|\s*$/.test(line)) line = line.trim().slice(1, -1).split('|').map((c) => c.trim()).join(' | ');
    line = line.replace(/^>\s?/, '').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\[video:\s*([^\]]*)\]\([^)]*\)\s*$/i, 'Video: $1');
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
