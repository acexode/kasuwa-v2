import { sql } from 'drizzle-orm';
import type { Tx } from '../../core/db/db.service';
import { INVOICE_REMINDER_TEMPLATE } from '../billing-docs/reminder-schedule';

type StandardTemplate = { name: string; category: 'UTILITY'; languages: Record<string, string> };

/** Member-facing WhatsApp notification: a title, a body and a link. Meta does not allow a variable at the start or end of a body. */
export const NOTIFICATION_TEMPLATE: StandardTemplate = {
  name: 'notification',
  category: 'UTILITY',
  languages: {
    en: 'New notification: {{1}}. {{2}} Open it here: {{3}} You can change these alerts in your Kasuwa settings.',
    fr: 'Nouvelle notification : {{1}}. {{2}} Ouvrez-la ici : {{3}} Vous pouvez modifier ces alertes dans vos paramètres Kasuwa.',
  },
};

export const STANDARD_TEMPLATES: StandardTemplate[] = [INVOICE_REMINDER_TEMPLATE as StandardTemplate, NOTIFICATION_TEMPLATE];

/**
 * Lists each standard template against every active WhatsApp number as PENDING, so admins see the exact text and can submit it.
 * A row that is still local (never submitted) gets the current wording; a submitted or synced row is left alone.
 */
export async function ensureStandardTemplates(tx: Tx, tenantId: string, only?: string[]): Promise<void> {
  const accounts = (await tx.execute(sql`select id from channel_account where kind = 'WHATSAPP' and status = 'ACTIVE' and deleted_at is null`)).rows as { id: string }[];
  for (const a of accounts) {
    for (const t of STANDARD_TEMPLATES.filter((x) => !only || only.includes(x.name))) {
      for (const [language, body] of Object.entries(t.languages)) {
        await tx.execute(sql`insert into channel_template (tenant_id, channel_account_id, name, language, category, status, components)
          values (${tenantId}, ${a.id}, ${t.name}, ${language}, ${t.category}, 'PENDING', ${JSON.stringify([{ type: 'BODY', text: body }])}::jsonb)
          on conflict (channel_account_id, name, language) do update set components = excluded.components, updated_at = now()
          where channel_template.external_id is null and channel_template.submitted_at is null and channel_template.status = 'PENDING'`);
      }
    }
  }
}
