/** Pure rules for the import pre-flight, kept apart from the database so they are easy to test. */
export type PreflightWarning = { code: 'NO_SUPPRESSION_DATA' | 'NO_UNSUBSCRIBE_DATA' | 'OPT_OUT_COLUMN_UNMAPPED' | 'UNVERIFIED_PRESET'; severity: 'high' | 'medium' | 'info'; message: string };

export type PreflightInput = {
  object: string;
  /** Mapped field paths. */
  targets: string[];
  headers: string[];
  /** Suppression files imported so far, by kind. */
  importedKinds: string[];
  /** Whether the tenant already holds email suppression rows from any source (live unsubscribes, bounces). */
  existingSuppressions: number;
  presetId?: string | null;
};

const OPT_OUT_HEADER = /opt.?out|unsubscrib|do not (e-?mail|mail|contact)|email status/i;
const EMAIL_OBJECTS = new Set(['person', 'lead']);

export function preflightWarnings(i: PreflightInput): PreflightWarning[] {
  const out: PreflightWarning[] = [];
  const hasEmail = i.targets.some((t) => t === 'emails' || t.startsWith('emails.'));
  if (!EMAIL_OBJECTS.has(i.object) || !hasEmail) return out;
  const optOutKinds = i.importedKinds.filter((k) => k === 'unsubscribed' || k === 'crm_opt_out' || k === 'spam_complaint' || k === 'hard_bounce');
  if (!optOutKinds.length) {
    out.push({
      code: 'NO_SUPPRESSION_DATA', severity: 'high',
      message: i.existingSuppressions > 0
        ? 'You have not imported any Zoho opt-out lists. People who unsubscribed in Zoho could be emailed once these contacts are loaded. Import the unsubscribed, bounced and spam-complaint lists first.'
        : 'No suppression data has been loaded. Anyone who opted out in Zoho Campaigns will be emailable after this import. Import the unsubscribed, bounced and spam-complaint lists first.',
    });
  } else if (!i.importedKinds.some((k) => k === 'unsubscribed' || k === 'crm_opt_out')) {
    out.push({ code: 'NO_UNSUBSCRIBE_DATA', severity: 'medium', message: 'Bounces were imported but no unsubscribed list. Add the unsubscribed contacts export so opt-outs are honoured.' });
  }
  const optOutHeader = i.headers.find((h) => OPT_OUT_HEADER.test(h));
  if (optOutHeader && !i.importedKinds.includes('crm_opt_out')) {
    out.push({ code: 'OPT_OUT_COLUMN_UNMAPPED', severity: 'medium', message: `The file has an opt-out column ("${optOutHeader}") that this import does not use. Import the same file as "CRM email opt-out" suppression data so those people are blocked.` });
  }
  if (i.presetId) out.push({ code: 'UNVERIFIED_PRESET', severity: 'info', message: 'The Zoho preset column names are unverified against a real export. Check the mapping against your file before starting.' });
  return out;
}
