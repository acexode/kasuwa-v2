import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import { badRequest } from '../../../core/http/problem';
import type { RequestContext } from '../../../core/request-context/request-context';
import { assertInsideDataDir } from '../../common/storage';
import { fileKind, readRows } from '../spreadsheet';
import { extractEmails, SUPPRESSION_KINDS, type SuppressionKind } from './suppression-extract';

const CHUNK = 2000;
const REASON: Partial<Record<SuppressionKind, 'unsubscribe' | 'bounce' | 'complaint'>> = { unsubscribed: 'unsubscribe', crm_opt_out: 'unsubscribe', hard_bounce: 'bounce', spam_complaint: 'complaint' };
/** Opt-outs and complaints are also written to the consent ledger so the person cannot be re-consented by accident; bounces are an address fact, not a consent one. */
const WRITES_CONSENT: ReadonlySet<SuppressionKind> = new Set(['unsubscribed', 'crm_opt_out', 'spam_complaint']);
const SOURCE = 'zoho-import';

export type SuppressionImportResult = {
  id: string; kind: SuppressionKind; fileName: string; totalRows: number; validEmails: number; invalidRows: number; duplicatesInFile: number;
  newlySuppressed: number; alreadySuppressed: number; consentWithdrawn: number; ignored: number; listMembersAdded: number; listId: string | null;
  /** Mailing-list members who are on the suppression list and will be skipped at send time. */
  suppressedListMembers: number; warnings: string[];
};

@Injectable()
export class SuppressionImportService {
  constructor(private readonly db: DbService) {}

  private assertAllowed(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has('IMPORT_CSV')) throw badRequest('You do not have permission to import data');
  }

  async import(ctx: RequestContext, input: { kind: string; path: string; fileName: string; listName?: string; emailColumn?: string }): Promise<SuppressionImportResult> {
    this.assertAllowed(ctx);
    if (!(SUPPRESSION_KINDS as readonly string[]).includes(input.kind)) throw badRequest(`kind must be one of ${SUPPRESSION_KINDS.join(', ')}`);
    const kind = input.kind as SuppressionKind;
    if (kind === 'mailing_list' && !input.listName?.trim()) throw badRequest('Give the mailing list a name');
    const path = assertInsideDataDir(input.path);
    const ft = fileKind(input.fileName);
    let headers: string[] = [];
    const data: unknown[][] = [];
    for await (const r of readRows(path, ft)) {
      if (r.rowNumber === 1) headers = r.cells.map((c) => String(c ?? '').trim());
      else data.push(r.cells);
    }
    const emailColumn = input.emailColumn ? headers.findIndex((h) => h.toLowerCase() === input.emailColumn!.toLowerCase()) : undefined;
    if (emailColumn !== undefined && emailColumn < 0) throw badRequest(`Column "${input.emailColumn}" not found in the file`);
    const ex = extractEmails(kind, headers, data, { emailColumn });
    if (ex.problem) throw badRequest(ex.problem);

    const result: SuppressionImportResult = {
      id: '', kind, fileName: input.fileName, totalRows: ex.total, validEmails: ex.rows.length, invalidRows: ex.invalid, duplicatesInFile: ex.duplicates,
      newlySuppressed: 0, alreadySuppressed: 0, consentWithdrawn: 0, ignored: 0, listMembersAdded: 0, listId: null, suppressedListMembers: 0, warnings: [],
    };
    if (ex.notOptedOut) result.warnings.push(`${ex.notOptedOut} rows were not flagged as opted out and were left alone.`);
    if (kind === 'soft_bounce') {
      result.ignored = ex.rows.length;
      result.warnings.push('Soft bounces are temporary (full mailbox, server busy), so they were not suppressed. Hard bounces are the ones to import.');
    }
    if (ex.invalid) result.warnings.push(`${ex.invalid} rows had no valid email address and were skipped.`);

    const reason = REASON[kind];
    for (let i = 0; i < ex.rows.length; i += CHUNK) {
      const chunk = ex.rows.slice(i, i + CHUNK);
      const emails = JSON.stringify(chunk.map((r) => r.email));
      await this.db.withTenantTx(ctx, async (tx) => {
        if (reason) {
          const inserted = await rows<{ email: string }>(tx, sql`insert into email_suppression (tenant_id, email, reason, source, note)
            select ${ctx.tenantId}::uuid, e, ${reason}, ${SOURCE}, ${input.fileName} from jsonb_array_elements_text(${emails}::jsonb) e
            on conflict do nothing returning email`);
          result.newlySuppressed += inserted.length;
          result.alreadySuppressed += chunk.length - inserted.length;
        }
        if (WRITES_CONSENT.has(kind)) {
          const actor = JSON.stringify({ source: 'IMPORT', name: ctx.userName ?? 'Import' });
          const evidence = JSON.stringify({ importedFrom: input.fileName, kind });
          // Contact-point rows apply to every record using the address, including contacts imported after this file.
          const c = await rows<{ id: string }>(tx, sql`insert into consent_record (tenant_id, subject_type, contact_point, purpose, channel, lawful_basis, status, source, evidence, withdrawn_at, created_by, updated_by)
            select ${ctx.tenantId}::uuid, 'contact_point', e, 'marketing', 'EMAIL', 'CONSENT', 'WITHDRAWN', ${SOURCE}, ${evidence}::jsonb, now(), ${actor}::jsonb, ${actor}::jsonb
            from jsonb_array_elements_text(${emails}::jsonb) e
            where not exists (select 1 from consent_record x where x.tenant_id = ${ctx.tenantId}::uuid and x.contact_point = e and x.channel = 'EMAIL' and x.purpose = 'marketing' and x.status = 'WITHDRAWN' and x.deleted_at is null)
            returning id`);
          result.consentWithdrawn += c.length;
        }
      });
    }

    if (kind === 'mailing_list') await this.addListMembers(ctx, input.listName!.trim(), ex.rows, result);

    const log = await this.db.withTenantTx(ctx, async (tx) =>
      row<{ id: string }>(tx, sql`insert into suppression_import (tenant_id, kind, file_name, list_id, total_rows, valid_emails, invalid_rows, newly_suppressed, already_suppressed, consent_withdrawn, ignored, list_members_added, created_by)
        values (${ctx.tenantId}, ${kind}, ${input.fileName}, ${result.listId}, ${result.totalRows}, ${result.validEmails}, ${result.invalidRows}, ${result.newlySuppressed}, ${result.alreadySuppressed},
          ${result.consentWithdrawn}, ${result.ignored}, ${result.listMembersAdded}, ${JSON.stringify({ source: 'IMPORT', name: ctx.userName ?? 'Import' })}::jsonb) returning id`),
    );
    result.id = log!.id;
    return result;
  }

  private async addListMembers(ctx: RequestContext, listName: string, members: { email: string; firstName?: string; lastName?: string }[], result: SuppressionImportResult): Promise<void> {
    const listId = await this.db.withTenantTx(ctx, async (tx) => {
      const existing = await row<{ id: string }>(tx, sql`select id from campaign_list where tenant_id = ${ctx.tenantId} and lower(name) = lower(${listName}) limit 1`);
      return existing?.id ?? (await row<{ id: string }>(tx, sql`insert into campaign_list (tenant_id, name) values (${ctx.tenantId}, ${listName}) returning id`))!.id;
    });
    result.listId = listId;
    for (let i = 0; i < members.length; i += CHUNK) {
      const payload = JSON.stringify(members.slice(i, i + CHUNK));
      await this.db.withTenantTx(ctx, async (tx) => {
        // The person link is by primary email, so a later campaign can merge contact fields.
        const added = await rows<{ email: string }>(tx, sql`insert into campaign_list_member (tenant_id, list_id, email, person_id, merge_data)
          select ${ctx.tenantId}::uuid, ${listId}::uuid, m.email, p.id,
            jsonb_strip_nulls(jsonb_build_object('firstName', m."firstName", 'lastName', m."lastName"))
          from jsonb_to_recordset(${payload}::jsonb) as m(email text, "firstName" text, "lastName" text)
          left join lateral (select id from person where tenant_id = ${ctx.tenantId}::uuid and deleted_at is null and lower(emails->>'primaryEmail') = m.email limit 1) p on true
          on conflict do nothing returning email`);
        result.listMembersAdded += added.length;
      });
    }
    const sup = await this.db.withTenantTx(ctx, (tx) => row<{ n: number }>(tx, sql`select count(*)::int n from campaign_list_member m where m.list_id = ${listId} and exists (select 1 from email_suppression s where s.tenant_id = m.tenant_id and s.email = m.email)`));
    result.suppressedListMembers = sup?.n ?? 0;
    if (result.suppressedListMembers) result.warnings.push(`${result.suppressedListMembers} members of this list are suppressed and will not be emailed.`);
    else if (!(await this.hasAny(ctx))) result.warnings.push('No unsubscribed / bounced / spam-complaint lists have been imported yet. Import those before sending to this list.');
  }

  private async hasAny(ctx: RequestContext): Promise<boolean> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ n: number }>(tx, sql`select count(*)::int n from suppression_import where kind <> 'mailing_list'`));
    return (r?.n ?? 0) > 0;
  }

  history(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) =>
      rows(tx, sql`select id, kind, file_name as "fileName", total_rows as "totalRows", valid_emails as "validEmails", invalid_rows as "invalidRows", newly_suppressed as "newlySuppressed",
        already_suppressed as "alreadySuppressed", consent_withdrawn as "consentWithdrawn", ignored, list_members_added as "listMembersAdded", created_at as "createdAt"
        from suppression_import order by created_at desc limit 100`),
    );
  }
}
