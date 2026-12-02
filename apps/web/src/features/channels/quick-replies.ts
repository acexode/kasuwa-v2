export const MAX_QUICK_REPLIES = 6;

/** One reply per line, trimmed, no blanks or repeats, capped to what the widget shows. */
export function parseQuickReplies(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const t = line.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (t && !out.includes(t)) out.push(t);
    if (out.length === MAX_QUICK_REPLIES) break;
  }
  return out;
}

export const quickRepliesText = (config: Record<string, unknown> | undefined): string =>
  Array.isArray(config?.quickReplies) ? (config!.quickReplies as unknown[]).filter((x): x is string => typeof x === 'string').join('\n') : '';
