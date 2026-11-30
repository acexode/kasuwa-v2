import { emailDomain, isPersonalDomain, normalizeEmail } from '../mail-common/addresses';
import type { ParsedMessage } from './parse';

export type FilterSettings = { excludeNonProfessional: boolean; excludeGroups: boolean; excludeBulk: boolean };
export type BlockEntry = { kind: 'email' | 'domain'; value: string };

export type SkipReason = 'blocked' | 'non_professional' | 'group' | 'bulk' | 'spam';

export function isBlocked(email: string, entries: BlockEntry[]): boolean {
  const e = normalizeEmail(email);
  const d = emailDomain(e);
  return entries.some((b) => {
    const v = b.value.toLowerCase();
    return b.kind === 'email' ? normalizeEmail(v) === e : d === v || d.endsWith(`.${v}`);
  });
}

const GROUP_LOCALPARTS = /^(team|sales|support|info|hello|contact|admin|office|billing|help|all|staff|group)(\+.*)?$/i;

/**
 * Decides whether a synced message is dropped. A message is kept if at least one counterparty
 * (anyone who is not the channel owner) survives the checks; spam and bulk always drop.
 */
export function shouldSkipMessage(
  msg: Pick<ParsedMessage, 'from' | 'to' | 'cc' | 'headers'>,
  ownerHandles: string[],
  settings: FilterSettings,
  blocklist: BlockEntry[],
  labels: string[] = [],
): SkipReason | null {
  const owners = new Set(ownerHandles.map(normalizeEmail));
  if (labels.some((l) => /^(SPAM|JUNK)$/i.test(l)) || /^yes/i.test(msg.headers['x-spam-flag'] ?? '')) return 'spam';
  if (settings.excludeBulk) {
    const precedence = (msg.headers['precedence'] ?? '').toLowerCase();
    if (msg.headers['list-unsubscribe'] || msg.headers['list'] || msg.headers['list-id'] || ['bulk', 'list', 'junk'].includes(precedence) || /auto-generated|auto-replied/i.test(msg.headers['auto-submitted'] ?? '')) return 'bulk';
  }
  const counterparties = [msg.from, ...msg.to, ...msg.cc].filter((a) => a.email && !owners.has(normalizeEmail(a.email)));
  if (counterparties.length === 0) return null;
  const surviving = counterparties.filter((a) => !isBlocked(a.email, blocklist));
  if (surviving.length === 0) return 'blocked';
  let reason: SkipReason | null = null;
  const kept = surviving.filter((a) => {
    if (settings.excludeNonProfessional && isPersonalDomain(a.email)) {
      reason = 'non_professional';
      return false;
    }
    if (settings.excludeGroups && GROUP_LOCALPARTS.test(a.email.split('@')[0] ?? '')) {
      reason = 'group';
      return false;
    }
    return true;
  });
  return kept.length === 0 ? reason : null;
}
