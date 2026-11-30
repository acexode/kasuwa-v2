import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { systemContext } from '../../core/request-context/request-context';
import type { ActionContext, ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { AssignmentService } from './assignment.service';
import { ConversionService, ConvertInput } from './conversion.service';
import { DbService } from '../../core/db/db.service';

export const leadConvertedTrigger: TriggerDefinition = {
  type: 'ext.lead_converted',
  eventTypes: ['lead.converted'],
  matches: (s, e) => e.type === 'lead.converted' && (typeof s.source !== 'string' || !s.source || e.payload.source === s.source),
  buildPayload: (e) => ({ leadId: e.recordId, ...e.payload }),
};

const ConvertSettings = z.object({ leadId: z.string().uuid() }).and(ConvertInput);
const AssignSettings = z.object({ leadId: z.string().uuid(), onlyUnassigned: z.boolean().optional() });

/** Registers the lead trigger and actions with the workflow engine: `ext.lead_converted`, `ext.lead_convert`, `ext.lead_assign_by_rule`. */
@Injectable()
export class LeadWorkflowRegistrations implements OnModuleInit {
  constructor(private readonly engine: RunEngineService, private readonly conversion: ConversionService, private readonly assignment: AssignmentService, private readonly db: DbService) {}

  onModuleInit(): void {
    this.engine.triggers.register(leadConvertedTrigger);
    this.engine.actions.register(this.convertAction());
    this.engine.actions.register(this.assignAction());
  }

  private ctx(a: ActionContext) {
    return { ...systemContext(a.tenantId, { type: 'workflow', id: a.workflowId }), causation: a.state.causation };
  }

  private convertAction(): ActionHandler {
    return {
      type: 'ext.lead_convert',
      settings: ConvertSettings,
      run: async (raw, a) => {
        const { leadId, ...rest } = ConvertSettings.parse(raw);
        const out = await this.conversion.convert(this.ctx(a), leadId, rest);
        return { kind: 'ok', output: out };
      },
    };
  }

  private assignAction(): ActionHandler {
    return {
      type: 'ext.lead_assign_by_rule',
      settings: AssignSettings,
      run: async (raw, a) => {
        const s = AssignSettings.parse(raw);
        const out = await this.assignment.assignLead(this.ctx(a), s.leadId, { onlyUnassigned: s.onlyUnassigned ?? false });
        return { kind: 'ok', output: out };
      },
    };
  }
}
