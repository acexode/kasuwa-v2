import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, type Tx } from '../../core/db/db.service';
import { unprocessable } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { READONLY_SYSTEM_FIELDS } from '../../core/metadata/standard-objects';
import { RecordWriteHookRegistry, type RecordWriteHookInput } from '../../core/records/write-hooks';
import { AssignmentService } from './assignment.service';

/** Transactions in which the conversion service is the writer: only they may flip a lead to converted. */
export const convertingTxs = new WeakSet<object>();

const CONVERSION_FIELDS = ['isConverted', 'convertedAt', 'convertedPersonId', 'convertedCompanyId', 'convertedOpportunityId'];
const MAPPING_TARGETS = ['person', 'company', 'opportunity'];

@Injectable()
export class LeadHooks implements OnModuleInit {
  constructor(
    private readonly hooks: RecordWriteHookRegistry,
    private readonly assignment: AssignmentService,
    private readonly metadata: MetadataService,
  ) {}

  onModuleInit(): void {
    this.hooks.register({ id: 'leads.lifecycle', objects: ['lead'], ops: ['create', 'update'], order: 30, run: (i) => this.lifecycle(i) });
    this.hooks.register({ id: 'leads.auto-assign', objects: ['lead'], ops: ['create'], order: 60, run: (i) => this.autoAssign(i) });
    this.hooks.register({ id: 'leads.mapping-valid', objects: ['leadFieldMapping'], ops: ['create', 'update'], order: 40, run: (i) => this.mapping(i) });
    this.hooks.register({ id: 'leads.rule-valid', objects: ['leadAssignmentRule'], ops: ['create', 'update'], order: 40, run: (i) => this.rule(i) });
  }

  /** Converted leads are read-only; nobody but the conversion service may mark a lead converted. */
  private lifecycle({ op, before, patch, tx }: RecordWriteHookInput): void {
    const converting = convertingTxs.has(tx);
    if (op === 'update' && before?.isConverted && !converting) {
      throw unprocessable('This lead was converted and is now read-only', [{ field: 'isConverted', message: 'Converted leads cannot be edited' }]);
    }
    if (converting) return;
    const forbidden = CONVERSION_FIELDS.filter((f) => f in patch && patch[f] !== undefined && patch[f] !== (before?.[f] ?? (f === 'isConverted' ? false : null)));
    if (forbidden.length || patch.status === 'CONVERTED') {
      throw unprocessable('Use the convert action to convert a lead', [{ field: forbidden[0] ?? 'status', message: 'Set only by lead conversion' }]);
    }
  }

  private async autoAssign({ ctx, id, patch, system, tx }: RecordWriteHookInput): Promise<void> {
    if (patch.ownerId) return;
    const candidate = { status: 'NEW', source: 'OTHER', ...patch, id };
    const pick = await this.assignment.pickOwner(tx, ctx, candidate);
    if (pick && system) system.ownerId = pick.ownerId;
  }

  private async rule({ patch, before }: RecordWriteHookInput): Promise<void> {
    const method = String(patch.method ?? before?.method ?? 'ROUND_ROBIN');
    const cfg = (patch.config !== undefined ? patch.config : before?.config) as { memberIds?: unknown; skill?: unknown } | null;
    const members = cfg?.memberIds;
    if ((method === 'ROUND_ROBIN' || method === 'LOAD_BALANCED') && (!Array.isArray(members) || !members.length)) {
      throw unprocessable('Pick at least one member for this method', [{ field: 'config', message: 'config.memberIds is required' }]);
    }
    if (method === 'SKILL' && (typeof cfg?.skill !== 'string' || !cfg.skill)) {
      throw unprocessable('A skill rule needs a skill', [{ field: 'config', message: 'config.skill is required' }]);
    }
    if (members !== undefined && (!Array.isArray(members) || members.some((m) => typeof m !== 'string'))) {
      throw unprocessable('memberIds must be a list of member ids', [{ field: 'config', message: 'Invalid memberIds' }]);
    }
  }

  /** A mapping must point at real, writable fields of the same type, once per target field. */
  private async mapping({ ctx, id, patch, before, tx }: RecordWriteHookInput): Promise<void> {
    const source = String(patch.sourceField ?? before?.sourceField ?? '');
    const targetObject = String(patch.targetObject ?? before?.targetObject ?? '');
    const targetField = String(patch.targetField ?? before?.targetField ?? '');
    const bad = (field: string, message: string) => unprocessable(message, [{ field, message }]);
    if (!MAPPING_TARGETS.includes(targetObject)) throw bad('targetObject', 'Target must be person, company or opportunity');
    const idx = await this.metadata.index(ctx.tenantId, tx);
    const from = idx.field('lead', source);
    if (!from) throw bad('sourceField', `Unknown lead field "${source}"`);
    const to = idx.field(targetObject, targetField);
    if (!to) throw bad('targetField', `Unknown ${targetObject} field "${targetField}"`);
    if (READONLY_SYSTEM_FIELDS.has(targetField) || to.type === 'FORMULA') throw bad('targetField', `"${targetField}" cannot be written`);
    if (from.type !== to.type) throw bad('targetField', `Field types differ (${from.type} vs ${to.type})`);
    const dup = await row(tx, sql`select 1 as x from lead_field_mapping where target_object = ${targetObject} and target_field = ${targetField} and deleted_at is null
      ${id ? sql`and id <> ${id}::uuid` : sql``} limit 1`);
    if (dup) throw bad('targetField', 'This target field is already mapped');
  }
}

export type { Tx };
