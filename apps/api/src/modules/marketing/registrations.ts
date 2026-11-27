import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { JourneysService } from './journeys.service';
import { ScoringService } from './scoring.service';

/** Triggers for the S5 registry, fed by the outbox events this module writes. */
export const marketingTriggers: TriggerDefinition[] = [
  {
    type: 'ext.marketing_form_submitted',
    eventTypes: ['marketing.form.submitted'],
    matches: (s, e) => e.type === 'marketing.form.submitted' && (s.formId === undefined || e.payload.formId === s.formId),
    buildPayload: (e) => ({ formId: e.payload.formId, personId: e.payload.personId, submissionId: e.payload.submissionId }),
  },
  {
    type: 'ext.marketing_journey_enrolled',
    eventTypes: ['marketing.journey.enrolled'],
    matches: (s, e) => e.type === 'marketing.journey.enrolled' && (s.journeyId === undefined || e.payload.journeyId === s.journeyId),
    buildPayload: (e) => ({ personId: e.recordId, journeyId: e.payload.journeyId, source: e.payload.source }),
  },
];

@Injectable()
export class MarketingRegistrations implements OnModuleInit {
  constructor(private readonly engine: RunEngineService, private readonly journeys: JourneysService, private readonly scoring: ScoringService) {}

  onModuleInit(): void {
    for (const t of marketingTriggers) this.engine.triggers.register(t);
    this.engine.actions.register(this.enrolAction());
    this.engine.actions.register(this.scoreAction());
    for (const [name, label, icon] of [
      ['marketing.form-submitted', 'Form submitted', 'clipboard-list'], ['marketing.page-visited', 'Web page visited', 'globe'], ['marketing.journey-sent', 'Journey message sent', 'send'],
      ['marketing.event-attended', 'Event attended', 'calendar-check'], ['marketing.opted-out', 'Opted out', 'ban'], ['sequence.step', 'Sequence step', 'list-ordered'], ['sequence.replied', 'Replied to sequence', 'reply'],
    ] as const) registerTimelineActivityType({ name, label, icon });
  }

  private enrolAction(): ActionHandler {
    const S = z.object({ journeyId: z.string().uuid(), personId: z.string().uuid() });
    return {
      type: 'ext.marketing_enrol_journey',
      settings: S,
      run: async (raw, a) => {
        const s = S.parse(raw);
        const enrolled = await this.journeys.enrol(a.tenantId, s.journeyId, s.personId, { source: `workflow:${a.workflowId}` });
        return { kind: 'ok', output: { enrolled } };
      },
    };
  }

  private scoreAction(): ActionHandler {
    const S = z.object({ personId: z.string().uuid() });
    return {
      type: 'ext.marketing_recompute_score',
      settings: S,
      run: async (raw, a) => ({ kind: 'ok', output: await this.scoring.recomputePerson(a.tenantId, S.parse(raw).personId) }),
    };
  }
}
