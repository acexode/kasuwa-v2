/**
 * Small subsequence fuzzy matcher (own implementation).
 * Returns a score > 0 when every query char appears in order in `text`, else 0.
 * Bonuses: consecutive chars, word starts, exact prefix. Case/diacritic-insensitive.
 */
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function fuzzyScore(query: string, text: string): number {
  const q = norm(query).replace(/\s+/g, '');
  if (!q) return 1;
  const t = norm(text);
  if (t === q) return 1000;
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return 0;
    const wordStart = found === 0 || /[\s\-_/.:]/.test(t[found - 1]!);
    streak = found === ti ? streak + 1 : 0;
    score += 1 + streak * 2 + (wordStart ? 5 : 0) - Math.min(found - ti, 5) * 0.1;
    ti = found + 1;
  }
  if (t.startsWith(q)) score += 20;
  return Math.max(score, 0.01);
}

/** Best score across several haystacks (label, keywords...). */
export function fuzzyBest(query: string, ...texts: (string | undefined)[]): number {
  let best = 0;
  for (const t of texts) if (t) best = Math.max(best, fuzzyScore(query, t));
  return best;
}
