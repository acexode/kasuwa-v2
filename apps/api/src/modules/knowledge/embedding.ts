/**
 * Local text embedding used for knowledge-base semantic search.
 *
 * The S7 AI gateway has no embeddings endpoint yet, so semantic search runs on a deterministic hashed bag-of-words/bigrams
 * vector (256 dims, L2-normalised). It captures lexical overlap and word order, not synonymy, and costs no credits and sends
 * no tenant text to a provider. A real embedding model can replace it by binding `KB_EMBEDDER`; vectors must be 256-dim
 * (the column is `vector(256)`), which fits models that support reduced dimensions.
 */

export const EMBED_DIM = 256;
export const EMBED_MODEL = 'hash-256-v1';

export type KbEmbedder = { model: string; embed(text: string): Promise<number[]> };
export const KB_EMBEDDER = Symbol.for('KB_EMBEDDER');

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'it', 'my', 'i', 'how', 'do', 'can', 'what', 'with', 'be', 'at', 'by', 'this', 'that', 'me', 'you', 'we', 'are', 'was', 'as', 'if']);

export function tokenize(text: string): string[] {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1 && !STOP.has(t));
}

/** FNV-1a, 32 bit. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hashEmbed(text: string, dim = EMBED_DIM): number[] {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  const add = (f: string, w: number): void => { counts.set(f, (counts.get(f) ?? 0) + w); };
  tokens.forEach((t, i) => {
    add(`u:${t}`, 1);
    if (i > 0) add(`b:${tokens[i - 1]}_${t}`, 0.5);
  });
  const v = new Array<number>(dim).fill(0);
  for (const [f, c] of counts) {
    const h = fnv(f);
    v[h % dim]! += (h & 0x80000000 ? -1 : 1) * Math.log1p(c);
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? v : v.map((x) => x / norm);
}

export const cosine = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/** pgvector text literal. */
export const toVectorLiteral = (v: number[]): string => `[${v.map((x) => Number(x.toFixed(6))).join(',')}]`;

/** Searchable text of an article. Title is repeated so it outweighs body words. */
export const articleText = (a: { title: string; summary?: string | null; body: string }): string => `${a.title}\n${a.title}\n${a.summary ?? ''}\n${a.body}`.slice(0, 20_000);

/** Reciprocal-rank fusion of ranked id lists. Returns ids with a score scaled to (0, 1]. */
export function fuse(lists: string[][], k = 60): { id: string; score: number }[] {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (k + rank + 1)));
  const max = lists.length / (k + 1);
  return [...score.entries()].map(([id, s]) => ({ id, score: Math.round((s / max) * 1000) / 1000 })).sort((a, b) => b.score - a.score);
}

/** Safe OR-tsquery text from free input: only letters and digits survive. */
export function toTsQueryText(q: string): string {
  return [...new Set(tokenize(q))].map((t) => t.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 12).join(' | ');
}

export const slugify = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'article';
