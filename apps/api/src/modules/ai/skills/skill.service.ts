import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import { PermissionFlag } from '@kasuwa/shared';
import type { ToolRegistry } from '../tools/registry';

export type Skill = { id: string; name: string; label: string; description: string; body: string; isSystem: boolean; isActive: boolean; allowedRoleIds: string[]; allowedTeamIds: string[] };

type SkillRow = { id: string; name: string; label: string; description: string; body: string; is_system: boolean; is_active: boolean; allowed_role_ids: string[]; allowed_team_ids: string[] };
const toSkill = (r: SkillRow): Skill => ({ id: r.id, name: r.name, label: r.label, description: r.description, body: r.body, isSystem: r.is_system, isActive: r.is_active, allowedRoleIds: r.allowed_role_ids ?? [], allowedTeamIds: r.allowed_team_ids ?? [] });
const uuidArray = (a: string[]) => `{${a.join(',')}}`;

/** Pure: may this person use the skill? No limit means everyone; otherwise one matching role or team is enough. */
export function canUseSkill(skill: Pick<Skill, 'allowedRoleIds' | 'allowedTeamIds'>, who: { roleIds: string[]; teamIds: string[] }): boolean {
  if (!skill.allowedRoleIds.length && !skill.allowedTeamIds.length) return true;
  return skill.allowedRoleIds.some((r) => who.roleIds.includes(r)) || skill.allowedTeamIds.some((t) => who.teamIds.includes(t));
}

export const SEED_SKILLS: Array<Pick<Skill, 'name' | 'label' | 'description' | 'body'>> = [
  {
    name: 'deal-review',
    label: 'Deal review',
    description: 'Assess a deal: health, risks, next steps.',
    body: '# Deal review\n1. Fetch the deal with get_record and its company and people.\n2. Use summarise_record for recent activity.\n3. Rate health (green, amber, red) with the evidence: stage age, last contact, open tasks, amount versus similar deals.\n4. List the top 3 risks and one concrete next step each.\n5. Offer to create tasks for the next steps (ask first).',
  },
  {
    name: 'meeting-prep',
    label: 'Meeting prep',
    description: 'Brief me before a meeting with a person or company.',
    body: '# Meeting prep\n1. Find the person or company with search_records.\n2. Summarise relationship history: last 5 interactions, open deals, open tasks.\n3. Note what changed since the last meeting.\n4. Suggest an agenda of 3 items and 3 questions to ask.',
  },
  {
    name: 'crm-hygiene',
    label: 'CRM hygiene',
    description: 'Find incomplete or stale records and propose fixes.',
    body: '# CRM hygiene\n1. Use list_objects to see key fields.\n2. Use search_records with filters to find: records missing email or phone, deals with no activity in 30 days, tasks overdue by more than 7 days.\n3. Group findings by owner. Propose fixes as update_record calls and wait for approval.',
  },
  {
    name: 'record-summary',
    label: 'Record summary',
    description: 'Summarise any record with its timeline.',
    body: '# Record summary\nCall summarise_record for the record, then present: status, last activity, open items, next best action. Keep it under 120 words.',
  },
  {
    name: 'qa-review',
    label: 'QA review',
    description: 'Review a call or chat against a quality checklist.',
    body: '# QA review\n1. Read the interaction transcript from the record timeline.\n2. Score greeting, discovery, resolution, compliance and closing from 1 to 5, quoting the evidence.\n3. Flag compliance misses (consent, disclosures) first.\n4. End with two coaching points. Never include customer phone numbers or card numbers in the review.',
  },
];

@Injectable()
export class SkillService {
  constructor(private readonly dbs: DbService) {}

  private async ensureSeeded(ctx: RequestContext): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      for (const s of SEED_SKILLS) {
        await tx.execute(
          sql`insert into ai_skill (tenant_id, name, label, description, body, is_system) values (${ctx.tenantId}, ${s.name}, ${s.label}, ${s.description}, ${s.body}, true) on conflict (tenant_id, name) do nothing`,
        );
      }
    });
  }

  /** The teams the caller belongs to (skills can be limited to teams). */
  private async teamIds(ctx: RequestContext): Promise<string[]> {
    if (ctx.actor.type !== 'user') return [];
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<{ team_id: string }>(tx, sql`select team_id from team_member where user_id = ${ctx.userId}`))).map((r) => r.team_id);
  }

  /** `usableOnly` hides skills the caller's roles and teams do not allow; the settings page lists everything. Non-user actors (agents, workflows) are never limited. */
  async list(ctx: RequestContext, opts: { activeOnly?: boolean; usableOnly?: boolean } = {}): Promise<Skill[]> {
    await this.ensureSeeded(ctx);
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<SkillRow>(tx, opts.activeOnly ? sql`select * from ai_skill where is_active order by label` : sql`select * from ai_skill order by label`));
    const all = r.map(toSkill);
    return opts.usableOnly && ctx.actor.type === 'user' ? this.filterUsable(ctx, all) : all;
  }

  private async filterUsable(ctx: RequestContext, all: Skill[]): Promise<Skill[]> {
    if (!all.some((s) => s.allowedRoleIds.length || s.allowedTeamIds.length)) return all;
    const who = { roleIds: ctx.roleIds, teamIds: await this.teamIds(ctx) };
    return all.filter((s) => canUseSkill(s, who));
  }

  async getByName(ctx: RequestContext, name: string): Promise<Skill | undefined> {
    await this.ensureSeeded(ctx);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<SkillRow>(tx, sql`select * from ai_skill where name = ${name} and is_active`));
    if (!r) return undefined;
    const skill = toSkill(r);
    if (ctx.actor.type !== 'user') return skill;
    return (await this.filterUsable(ctx, [skill])).length ? skill : undefined;
  }

  async upsert(ctx: RequestContext, input: { name: string; label: string; description?: string; body: string; isActive?: boolean; allowedRoleIds?: string[]; allowedTeamIds?: string[] }): Promise<Skill> {
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(input.name)) throw new RangeError('Skill name must be lowercase letters, digits and dashes');
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      row<SkillRow>(
        tx,
        sql`insert into ai_skill (tenant_id, name, label, description, body, is_active, allowed_role_ids, allowed_team_ids) values (${ctx.tenantId}, ${input.name}, ${input.label}, ${input.description ?? ''}, ${input.body}, ${input.isActive ?? true}, ${uuidArray(input.allowedRoleIds ?? [])}::uuid[], ${uuidArray(input.allowedTeamIds ?? [])}::uuid[])
            on conflict (tenant_id, name) do update set label = excluded.label, description = excluded.description, body = excluded.body, is_active = excluded.is_active, allowed_role_ids = excluded.allowed_role_ids, allowed_team_ids = excluded.allowed_team_ids, updated_at = now() returning *`,
      ),
    );
    return toSkill(r!);
  }

  async remove(ctx: RequestContext, name: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<{ is_system: boolean }>(tx, sql`select is_system from ai_skill where name = ${name}`);
      if (r?.is_system) {
        // System skills can be switched off but not deleted.
        await tx.execute(sql`update ai_skill set is_active = false where name = ${name}`);
      } else {
        await tx.execute(sql`delete from ai_skill where name = ${name}`);
      }
    });
  }

  /** Playbooks are loaded on demand: the model sees names, then pulls a body with `load_skill`. */
  registerTools(reg: ToolRegistry): void {
    reg.register({
      name: 'list_skills',
      description: 'List the available skill playbooks (name and description).',
      schema: z.object({}),
      kind: 'read',
      flag: PermissionFlag.AI,
      execute: async (_a, { ctx }) => (await this.list(ctx, { activeOnly: true, usableOnly: true })).map((s) => ({ name: s.name, description: s.description })),
    });
    reg.register({
      name: 'load_skill',
      description: 'Load a skill playbook by name and follow its steps.',
      schema: z.object({ name: z.string() }),
      kind: 'read',
      flag: PermissionFlag.AI,
      execute: async ({ name }, { ctx }) => {
        const s = await this.getByName(ctx, name);
        if (!s) throw new Error(`Unknown skill ${name}`);
        return { name: s.name, instructions: s.body };
      },
    });
  }
}
