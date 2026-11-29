import { Module } from '@nestjs/common';
import { CAMPAIGN_SECRET } from '../campaigns/campaigns.service';
import { S4Module } from '../common/s4.module';
import { FormsController } from '../forms/forms.controller';
import { FormsService } from '../forms/forms.service';
import { MarketingPublicController } from '../forms/public.controller';
import { TrackingService } from '../messaging/tracking.service';
import { SegmentsController } from '../segments/segments.controller';
import { SegmentsService } from '../segments/segments.service';
import { SequencesController } from '../sequences/sequences.controller';
import { SequencesService } from '../sequences/sequences.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AbTestService } from './ab-tests.service';
import { ActivityService } from './activity.service';
import { AttributionService } from './attribution.service';
import { BroadcastsService } from './broadcasts.service';
import { MarketingEventsService } from './events.service';
import { JourneysService } from './journeys.service';
import { FallbackLeadPort } from './lead-fallback';
import { MarketingController } from './marketing.controller';
import { MarketingOverviewService } from './overview.service';
import { MarketingWorkers } from './marketing.workers';
import { OptOutService } from './optout.service';
import { MarketingRegistrations } from './registrations';
import { ScoringService } from './scoring.service';
import { registerMarketingObjects } from './standard-objects';
import { VisitorsService } from './visitors.service';

registerMarketingObjects();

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
    FallbackLeadPort, ScoringService, JourneysService, ActivityService, AttributionService, VisitorsService, SegmentsService, SequencesService, FormsService,
    AbTestService, MarketingOverviewService, BroadcastsService, OptOutService, MarketingEventsService, MarketingRegistrations, MarketingWorkers,
  ],
  exports: [SegmentsService, JourneysService, SequencesService, ScoringService, OptOutService, BroadcastsService, ActivityService],
})
export class MarketingModule {}
