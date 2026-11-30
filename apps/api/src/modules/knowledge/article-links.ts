import { sql } from 'drizzle-orm';
import type { Tx } from '../../core/db/db.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * References to knowledge articles inside a reply: portal help links (`/help/<slug or id>`), the workspace's record links
 * (`/objects/knowledgeArticle/<id>`) and its knowledge page (`?article=<id>`). Only URLs are read, never bare words.
 */
export function extractArticleRefs(body: string): string[] {
  const refs = new Set<string>();
  for (const raw of body.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? []) {
    let url: URL;
    try { url = new URL(raw.replace(/[.,;:!?]+$/, '')); } catch { continue; }
    const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const help = parts.lastIndexOf('help');
    if (help >= 0 && parts[help + 1]) refs.add(parts[help + 1]!);
    const rec = parts.indexOf('knowledgeArticle');
    if (rec >= 0 && parts[rec + 1] && UUID.test(parts[rec + 1]!)) refs.add(parts[rec + 1]!);
    const q = url.searchParams.get('article');
    if (q && UUID.test(q)) refs.add(q);
  }
  return [...refs].slice(0, 20);
}

/** Links the ticket to every article the reply points at. Idempotent, and the same row the manual Link toggle writes. */
export async function autoLinkArticles(tx: Tx, a: { tenantId: string; ticketId: string; memberId: string | null; body: string }): Promise<number> {
  const refs = extractArticleRefs(a.body);
  if (!refs.length) return 0;
  const ids = refs.filter((r) => UUID.test(r));
  const slugs = refs.filter((r) => !UUID.test(r));
  const idList = ids.length ? sql`id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql`false`;
  const slugList = slugs.length ? sql`slug in (${sql.join(slugs.map((s) => sql`${s}`), sql`, `)})` : sql`false`;
  const res = await tx.execute(sql`insert into ticket_article_link (tenant_id, ticket_id, article_id, linked_by)
    select ${a.tenantId}, ${a.ticketId}, id, ${a.memberId} from knowledge_article where deleted_at is null and (${idList} or ${slugList})
    on conflict (ticket_id, article_id) do nothing`);
  return res.rowCount ?? 0;
}
