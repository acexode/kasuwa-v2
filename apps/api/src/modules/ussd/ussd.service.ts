import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag, uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { patchSchema } from '../channels/patch';
import { publicApiBase } from '../channels/accounts.service';
import { normalizePhone } from '../channels/phone';
import { CHANNEL_SEND_PORT, LEAD_PORT, leadFallback, type ChannelSendPort, type LeadPort } from '../channels/ports';
import { runUssd, UssdTree, validateTree, type UssdAction } from './engine';

const MenuInput = z.object({ name: z.string().min(1).max(120), serviceCode: z.string().min(1).max(40), tree: UssdTree.default({ start: null, nodes: [] }) });

type MenuRow = { id: string; tenant_id: string; name: string; service_code: string; webhook_token: string; tree: UssdTree; status: 'DRAFT' | 'LIVE' | 'OFF'; created_at: string };

const present = (m: MenuRow) => ({ id: m.id, name: m.name, serviceCode: m.service_code, tree: m.tree, status: m.status, webhookUrl: `${publicApiBase()}/api/v1/public/ussd/${m.webhook_token}`, problems: validateTree(m.tree), createdAt: toIso(m.created_at) });

@Injectable()
export class UssdService {
  private readonly log = new Logger(UssdService.name);
  constructor(
    private readonly db: DbService,
    private readonly perms: PermissionService,
    private readonly records: RecordsService,
    @Optional() @Inject(LEAD_PORT) private readonly lead?: LeadPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly sender?: ChannelSendPort,
  ) {}

  async list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<MenuRow>(tx, sql`select * from ussd_menu order by name`)).map(present));
  }

  async get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => present(await this.rowOf(tx, id)));
  }

  private async rowOf(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], id: string): Promise<MenuRow> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('USSD menu not found');
    const r = await row<MenuRow>(tx, sql`select * from ussd_menu where id = ${id}`);
    if (!r) throw notFound('USSD menu not found');
    return r;
  }

  async create(ctx: RequestContext, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    const i = MenuInput.parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const m = await row<MenuRow>(tx, sql`insert into ussd_menu (id, tenant_id, name, service_code, webhook_token, tree) values (${uuidv7()}, ${ctx.tenantId}, ${i.name}, ${i.serviceCode}, ${randomBytes(24).toString('base64url')}, ${JSON.stringify(i.tree)}::jsonb) returning *`);
      return present(m!);
    });
  }

  async update(ctx: RequestContext, id: string, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    const i = patchSchema(MenuInput).extend({ status: z.enum(['DRAFT', 'LIVE', 'OFF']).optional() }).parse(raw) as Partial<z.infer<typeof MenuInput>> & { status?: 'DRAFT' | 'LIVE' | 'OFF' };
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.rowOf(tx, id);
      const tree = i.tree ?? cur.tree;
      const status = i.status ?? cur.status;
      if (status === 'LIVE') {
        const problems = validateTree(tree);
        if (problems.length) throw unprocessable('The menu has problems and cannot go live', problems.map((message) => ({ field: 'tree', message })));
      }
      const m = await row<MenuRow>(tx, sql`update ussd_menu set name = ${i.name ?? cur.name}, service_code = ${i.serviceCode ?? cur.service_code}, tree = ${JSON.stringify(tree)}::jsonb, status = ${status} where id = ${id} returning *`);
      return present(m!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`delete from ussd_menu where id = ${id} returning id`))) throw notFound('USSD menu not found');
    });
  }

  /** Simulates a session for the builder. No CRM actions run. */
  async simulate(ctx: RequestContext, id: string, body: { answers?: string[] }) {
    const m = await this.db.withTenantTx(ctx, (tx) => this.rowOf(tx, id));
    const r = runUssd(m.tree, body.answers ?? [], { phone: '+2348000000000' });
    return { response: `${r.kind} ${r.text}`, kind: r.kind, text: r.text, pendingActions: r.actions };
  }

  /** Africa's Talking callback: `sessionId, serviceCode, phoneNumber, text` -> `CON ...` or `END ...` (text/plain). */
  async handle(token: string, form: Record<string, string>): Promise<string> {
    const hit = await this.db.withGlobalTx((tx) => row<{ id: string; tenant_id: string }>(tx, sql`select * from kasuwa_ussd_by_token(${token})`));
    if (!hit) return 'END This service is not available.';
    const ctx = systemContext(hit.tenant_id, { type: 'system', id: 'ussd' });
    const menu = await this.db.withTenantTx(ctx, (tx) => row<MenuRow>(tx, sql`select * from ussd_menu where id = ${hit.id}`));
    if (!menu) return 'END This service is not available.';
    const sessionId = form.sessionId ?? 'unknown';
    const phone = normalizePhone(form.phoneNumber ?? '') ?? form.phoneNumber ?? '';
    const answers = (form.text ?? '').split('*').filter((_, i, a) => !(a.length === 1 && a[0] === ''));
    const result = runUssd(menu.tree, answers, { phone });

    const done = await this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<{ vars: { done?: string[] } }>(tx, sql`insert into ussd_session (tenant_id, menu_id, session_id, phone, node_id, vars) values (${ctx.tenantId}, ${menu.id}, ${sessionId}, ${phone}, null, '{}'::jsonb)
        on conflict (menu_id, session_id) do update set updated_at = now() returning vars`);
      return new Set(s?.vars.done ?? []);
    });
    const fresh = result.actions.filter((a) => !done.has(a.nodeId));
    for (const a of fresh) {
      try {
        await this.runAction(ctx, a, phone, result.vars);
      } catch (e) {
        this.log.error(`USSD action ${a.action} failed: ${(e as Error).message}`);
      }
    }
    if (fresh.length) {
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update ussd_session set vars = ${JSON.stringify({ done: [...done, ...fresh.map((a) => a.nodeId)] })}::jsonb where menu_id = ${menu.id} and session_id = ${sessionId}`));
    }
    return `${result.kind} ${result.text}`;
  }

  private async runAction(ctx: RequestContext, a: UssdAction, phone: string, vars: Record<string, string>): Promise<void> {
    const name = a.params.name ?? vars.name ?? '';
    const [first = '', ...rest] = name.trim().split(/\s+/);
    const makePerson = async (): Promise<string> => {
      const p = await this.db.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, 'person', { name: { firstName: first || 'USSD', lastName: rest.join(' ') }, phones: { primaryPhoneNumber: phone, additionalPhones: [] } }));
      return String(p.id);
    };
    switch (a.action) {
      case 'capture_lead': {
        const r = await (this.lead ?? leadFallback).captureLead(ctx, { name, phone, message: a.params.message, channel: 'ussd' }, 'ussd');
        if (!r) await makePerson();
        break;
      }
      case 'create_contact':
        await makePerson();
        break;
      case 'create_task':
        await this.db.withTenantTx(ctx, (tx) => this.records.create(tx, ctx, 'task', { title: a.params.title ?? 'USSD request' }));
        break;
      case 'send_sms':
        if (this.sender && a.params.text) await this.sender.send(ctx, { channel: 'SMS', purpose: 'transactional', to: phone, text: a.params.text, sender: { type: 'SYSTEM' } });
        break;
    }
  }
}
