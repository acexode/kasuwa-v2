import { Injectable, OnModuleInit } from '@nestjs/common';
import { UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { conflict, notFound, unprocessable } from '../../core/http/problem';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { LogicFunctionsService } from '../logic-functions/logic-functions.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { isSafeUrl, isVisible, mergeUrl, validateExpression, type ButtonUser } from './logic';

type ButtonRow = {
  id: string; name: string; target_object: string; placement: 'RECORD' | 'LIST' | 'BOTH'; action_type: 'URL' | 'WORKFLOW' | 'FUNCTION'; url_template: string | null;
  workflow_id: string | null; function_name: string | null; visibility_expression: string | null; icon: string | null; confirm_message: string | null; open_in_new_tab: boolean;
};

export type ButtonDto = { id: string; label: string; icon: string | null; actionType: ButtonRow['action_type']; confirmMessage: string | null; openInNewTab: boolean; href: string | null };

const user = (ctx: RequestContext): ButtonUser => ({ id: ctx.userId, memberId: ctx.memberId, name: ctx.userName ?? '' });

@Injectable()
export class ButtonsService implements OnModuleInit {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly workflows: WorkflowsService,
    private readonly functions: LogicFunctionsService,
  ) {}

  /** Definitions are ordinary records (`customButton`); this hook keeps them safe and complete. */
  onModuleInit(): void {
    this.hooks.register({
      id: 'w410-custom-button', objects: ['customButton'], ops: ['create', 'update'], order: 60,
      run: ({ before, patch }) => {
        const m = { ...(before ?? {}), ...patch } as Record<string, unknown>;
        const errors: { field: string; message: string }[] = [];
        const type = m.actionType as string | undefined;
        if (type === 'URL') {
          const tpl = String(m.urlTemplate ?? '');
          if (!tpl.trim()) errors.push({ field: 'urlTemplate', message: 'A URL is required' });
          else if (!tpl.trim().startsWith('{{') && !isSafeUrl(tpl)) errors.push({ field: 'urlTemplate', message: 'Use an https:// URL, mailto:, tel: or a path starting with /' });
        }
        if (type === 'WORKFLOW' && !m.workflowId) errors.push({ field: 'workflowId', message: 'Choose a workflow' });
        if (type === 'FUNCTION' && !String(m.functionName ?? '').trim()) errors.push({ field: 'functionName', message: 'Choose a logic function' });
        const bad = validateExpression(m.visibilityExpression as string | undefined);
        if (bad) errors.push({ field: 'visibilityExpression', message: bad });
        if (errors.length) throw new UnprocessableEntityException({ message: 'Invalid button', errors });
      },
    });
  }

  private async load(ctx: RequestContext, q: { object: string; placement?: 'RECORD' | 'LIST'; id?: string }): Promise<ButtonRow[]> {
    return this.dbs.withTenantTx(ctx, (tx) => rows<ButtonRow>(tx, sql`
      select id, name, target_object, placement, action_type, url_template, workflow_id, function_name, visibility_expression, icon, confirm_message, open_in_new_tab
      from custom_button
      where deleted_at is null and is_active and target_object = ${q.object}
        and (${q.placement ?? null}::text is null or placement in (${q.placement ?? null}, 'BOTH'))
        and (${q.id ?? null}::uuid is null or id = ${q.id ?? null}::uuid)
      order by position, created_at`));
  }

  private async recordFor(ctx: RequestContext, object: string, id: string): Promise<Record<string, unknown>> {
    return this.dbs.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, object, id));
  }

  /** Buttons the caller may see for an object (and, on a record page, for that record). */
  async list(ctx: RequestContext, q: { object: string; placement: 'RECORD' | 'LIST'; recordId?: string }): Promise<ButtonDto[]> {
    const defs = await this.load(ctx, q);
    const rec = q.recordId ? await this.recordFor(ctx, q.object, q.recordId) : null;
    return defs
      .filter((b) => isVisible(b.visibility_expression, rec, user(ctx)))
      .map((b) => ({
        id: b.id, label: b.name, icon: b.icon, actionType: b.action_type, confirmMessage: b.confirm_message, openInNewTab: b.open_in_new_tab,
        href: b.action_type === 'URL' && b.url_template && rec ? this.url(b.url_template, rec, ctx) : null,
      }));
  }

  private url(template: string, rec: Record<string, unknown>, ctx: RequestContext): string | null {
    const out = mergeUrl(template, { ...rec, record: rec, user: user(ctx) });
    return isSafeUrl(out) ? out : null;
  }

  /** Runs a button. Visibility is checked again here: the client's list is a convenience, not an authorisation. */
  async run(ctx: RequestContext, id: string, input: { recordId?: string; recordIds?: string[] }) {
    const [b] = await this.dbs.withTenantTx(ctx, (tx) => rows<ButtonRow>(tx, sql`
      select id, name, target_object, placement, action_type, url_template, workflow_id, function_name, visibility_expression, icon, confirm_message, open_in_new_tab
      from custom_button where id = ${id} and deleted_at is null and is_active`));
    if (!b) throw notFound('Button not found');
    const ids = input.recordIds?.length ? input.recordIds : input.recordId ? [input.recordId] : [];
    if (b.placement === 'RECORD' && ids.length !== 1) throw unprocessable('This button runs on exactly one record');
    if (b.placement === 'LIST' && ids.length > 500) throw unprocessable('At most 500 records');
    const recs: Record<string, unknown>[] = [];
    for (const rid of ids) {
      const rec = await this.recordFor(ctx, b.target_object, rid);
      if (!isVisible(b.visibility_expression, rec, user(ctx))) throw conflict('This button is not available for that record');
      recs.push(rec);
    }
    if (!ids.length && b.visibility_expression?.trim()) throw conflict('This button needs a record to check its visibility');

    switch (b.action_type) {
      case 'URL': {
        const url = this.url(b.url_template ?? '', recs[0] ?? {}, ctx);
        if (!url) throw unprocessable('The button produced an unsafe or empty URL');
        return { kind: 'url' as const, url, newTab: b.open_in_new_tab };
      }
      case 'WORKFLOW': {
        const runs = await this.workflows.triggerManual(ctx, b.workflow_id!, ids, b.target_object);
        return { kind: 'workflow' as const, runIds: (runs as { id?: string }[]).map((r) => r.id).filter(Boolean) };
      }
      case 'FUNCTION': {
        const value = await this.functions.invokeByName(ctx, b.function_name!, { object: b.target_object, recordIds: ids, records: recs, source: 'custom-button', buttonId: b.id });
        return { kind: 'function' as const, value: value ?? null };
      }
    }
  }
}
