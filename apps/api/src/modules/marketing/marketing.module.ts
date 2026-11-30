import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { systemContext } from '../../core/request-context/request-context';
import { CAMPAIGN_SECRET } from '../campaigns/campaigns.service';
import { S4Module } from '../common/s4.module';
import { JourneyHooks } from './journey.hooks';
import { FormsController } from '../forms/forms.controller';
import { FormsService } from '../forms/forms.service';
import { MarketingPublicController } from '../forms/public.controller';
import { TrackingService } from '../messaging/tracking.service';
import { SegmentsController } from '../segments/segments.controller';
import { SegmentsService } from '../segments/segments.service';
import { SequencesController } from '../sequences/sequences.controller';
import { SequencesService } from '../sequences/sequences.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AbExperimentsService } from './ab-experiments.service';
import { AbTestService } from './ab-tests.service';
import { AttributionReportsService } from './attribution-reports.service';
import { ActivityService } from './activity.service';
import { AttributionService } from './attribution.service';
import { BroadcastsService } from './broadcasts.service';
import { EventRemindersService } from './event-reminders.service';
import { MarketingSettingsService } from './marketing-settings.service';
import { MarketingEventsService } from './events.service';
import { JourneysService } from './journeys.service';
import { FallbackLeadPort } from './lead-fallback';
import { MarketingController } from './marketing.controller';
import { MarketingOverviewService } from './overview.service';
import { MarketingScreensService } from './screens.service';
import { MarketingWorkers } from './marketing.workers';
import { OptOutService } from './optout.service';
import { MarketingRegistrations } from './registrations';
import { ScoringService } from './scoring.service';
import { registerMarketingObjects } from './standard-objects';
import { VisitorsService } from './visitors.service';

registerMarketingObjects();

/** W18-B added fields to the event objects: register them once for tenants that predate them (idempotent upsert). */
@Injectable()
class MarketingMetadataBootstrap implements OnApplicationBootstrap {
  private readonly log = new Logger('MarketingMetadataBootstrap');
  constructor(private readonly db: DbService, private readonly metadata: MetadataService) {}

  onApplicationBootstrap(): void {
    // Background, and skipped under tests (test databases hold hundreds of tenants).
    if (process.env.VITEST) return;
    void this.sync();
  }

  private async sync(): Promise<void> {
    try {
      const stale = await rows<{ id: string }>(this.db.ownerDb, sql`select t.id from tenant t where t.status = 'active' and exists (select 1 from object_metadata o where o.tenant_id = t.id and o.api_name = 'marketingEvent')
        and not exists (select 1 from field_metadata f join object_metadata o on o.id = f.object_id where o.tenant_id = t.id and o.api_name = 'marketingEvent' and f.api_name = 'hostName')`);
      for (const t of stale) await this.db.withTenantTx(systemContext(t.id), (tx) => this.metadata.syncStandardObjects(tx, t.id));
    } catch (e) {
      this.log.warn(`could not sync marketing objects for existing tenants: ${(e as Error).message}`);
    }
  }
}

/**
 * W4-4 marketing automation: segments, journeys, sequences, lead scoring, forms and landing pages, attribution, A/B tests,
 * WhatsApp/SMS broadcasts, events and web visitor tracking.
 *
 * Ports consumed (tokens in ./ports.ts and forms.service.ts): CONSENT_PORT, CHANNEL_SEND_PORT, LEAD_PORT, SCORING_PORT, CAPTCHA_VERIFIER.
 * Wave 5 binds them by providing the tokens from a global module; until then every one has a safe fallback (consent denies).
 */
@Module({
  imports: [S4Module, WorkflowsModule],
  controllers: [MarketingController, SegmentsController, SequencesController, FormsController, MarketingPublicController],
  providers: [
    // The S6 module does not export these two, so this module owns its own instances (same values).
    TrackingService,
    { provide: CAMPAIGN_SECRET, useFactory: () => process.env.CAMPAIGN_SECRET ?? process.env.ENCRYPTION_KEY ?? '' },
    JourneyHooks, FallbackLeadPort, ScoringService, JourneysService, ActivityService, AttributionService, VisitorsService, SegmentsService, SequencesService, FormsService,
    AbTestService, AbExperimentsService, AttributionReportsService, MarketingOverviewService, MarketingScreensService, BroadcastsService, MarketingSettingsService, EventRemindersService, OptOutService, MarketingEventsService, MarketingRegistrations, MarketingWorkers, MarketingMetadataBootstrap,
  ],
  exports: [SegmentsService, JourneysService, SequencesService, ScoringService, OptOutService, BroadcastsService, ActivityService],
})
export class MarketingModule {}
