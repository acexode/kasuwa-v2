import { simpleParser, type AddressObject, type Attachment } from 'mailparser';
import { normalizeEmail } from '../mail-common/addresses';
import { stripQuotedText } from './quoted-history';

export type Address = { email: string; name: string | null };
export type ParsedAttachment = { filename: string; contentType: string; size: number; contentId?: string; content?: Buffer };

/** Provider-neutral message as produced by every sync driver. */
export type ParsedMessage = {
  providerMessageId: string;
  providerThreadId: string | null;
  headerMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  text: string;
  html: string | null;
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  sentAt: Date;
  headers: Record<string, string>;
  attachments: ParsedAttachment[];
  folderExternalId?: string;
  labels?: string[];
  isRead?: boolean;
};

function addrs(o: AddressObject | AddressObject[] | undefined): Address[] {
  if (!o) return [];
  const list = Array.isArray(o) ? o : [o];
  return list
    .flatMap((a) => a.value)
    .filter((v) => v.address)
    .map((v) => ({ email: normalizeEmail(v.address!), name: v.name || null }));
}

const cleanId = (s: string | undefined | null): string | null => (s ? s.trim().replace(/^<|>$/g, '') : null) || null;

export async function parseMime(raw: Buffer | string, providerMessageId: string, extra: Partial<ParsedMessage> = {}): Promise<ParsedMessage> {
  const m = await simpleParser(raw);
  const headers: Record<string, string> = {};
  for (const [k, v] of m.headers) {
    if (typeof v === 'string') headers[k] = v;
    else if (v && typeof v === 'object' && 'text' in v && typeof (v as { text: unknown }).text === 'string') headers[k] = (v as { text: string }).text;
    else if (v !== undefined && v !== null) headers[k] = v instanceof Date ? v.toISOString() : JSON.stringify(v); // e.g. list-unsubscribe objects: presence is what matters
  }
  const refs = Array.isArray(m.references) ? m.references : m.references ? [m.references] : [];
  return {
    providerMessageId,
    providerThreadId: null,
    headerMessageId: cleanId(m.messageId),
    inReplyTo: cleanId(m.inReplyTo),
    references: refs.map((r) => cleanId(r)).filter((r): r is string => !!r),
    subject: m.subject ?? '',
    text: stripQuotedText(m.text ?? ''),
    html: typeof m.html === 'string' ? m.html : null,
    from: addrs(m.from)[0] ?? { email: '', name: null },
    to: addrs(m.to),
    cc: addrs(m.cc),
    bcc: addrs(m.bcc),
    sentAt: m.date ?? new Date(),
    headers,
    attachments: (m.attachments ?? []).map((a: Attachment) => ({ filename: a.filename ?? 'attachment', contentType: a.contentType, size: a.size, contentId: a.cid, content: a.content })),
    ...extra,
  };
}

/** Normalises a subject for thread fallback matching ("Re: Fwd: Hello" -> "hello"). */
export function threadSubjectKey(subject: string): string {
  return subject.replace(/^((re|fwd?|aw|sv)\s*:\s*)+/gi, '').trim().toLowerCase();
}
