import { Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, type Tx } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway, isAiConfigured } from '../ai/gateway/gateway.service';
import { LONG_SILENCE_MS } from './review.logic';

export const DEFAULT_SILENCE_SECONDS = LONG_SILENCE_MS / 1000;

export const QaSettingsInput = z.object({
  longSilenceSeconds: z.number().int().min(5).max(600),
  aiSecondOpinion: z.boolean(),
});

export type QaSettings = { longSilenceSeconds: number; aiSecondOpinion: boolean };

/** Settings -> QA: when a call counts as a long silence, and whether AI may double-check borderline compliance matches. */
@Injectable()
export class QaSettingsService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService, @Optional() private readonly ai?: AiGateway) {}

  /** Read inside a caller's transaction; the defaults apply until the workspace saves its own. */
  async load(tx: Tx): Promise<QaSettings> {
    const r = await row<{ long_silence_seconds: number; ai_second_opinion: boolean }>(tx, sql`select long_silence_seconds, ai_second_opinion from qa_settings`);
    return { longSilenceSeconds: r?.long_silence_seconds ?? DEFAULT_SILENCE_SECONDS, aiSecondOpinion: r?.ai_second_opinion ?? false };
  }

  async get(ctx: RequestContext) {
    const s = await this.db.withTenantTx(ctx, (tx) => this.load(tx));
    // The switch only means something when a provider is configured, so the screen hides it otherwise.
    const aiAvailable = this.ai ? isAiConfigured(await this.ai.getSettings(ctx.tenantId)) : false;
    return { ...s, aiAvailable, defaultSilenceSeconds: DEFAULT_SILENCE_SECONDS };
  }

  async put(ctx: RequestContext, body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.QA_MANAGE);
    const b = parse(QaSettingsInput, body);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into qa_settings (tenant_id, long_silence_seconds, ai_second_opinion, updated_by, updated_at)
      values (${ctx.tenantId}, ${b.longSilenceSeconds}, ${b.aiSecondOpinion}, ${ctx.memberId ?? null}, now())
      on conflict (tenant_id) do update set long_silence_seconds = excluded.long_silence_seconds, ai_second_opinion = excluded.ai_second_opinion, updated_by = excluded.updated_by, updated_at = now()`));
    return this.get(ctx);
  }
}
