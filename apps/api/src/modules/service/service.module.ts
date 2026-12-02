import { Global, Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { systemContext } from '../../core/request-context/request-context';
import { AiModule } from '../ai/ai.module';
import { BusinessHoursController } from '../business-hours/business-hours.controller';
import { BusinessHoursService } from '../business-hours/business-hours.service';
import { BUSINESS_HOURS_PORT } from '../business-hours/ports';
import { AnswerBotService } from '../knowledge/answer-bot.service';
import { KnowledgeAuthoringService } from '../knowledge/knowledge-authoring.service';
import { KnowledgeInsightsService } from '../knowledge/knowledge-insights.service';
import { SurveyThemesService } from '../surveys/survey-themes.service';
import { KnowledgeController } from '../knowledge/knowledge.controller';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PublicFrameOriginsController, PublicSurveysController, SurveysController } from '../surveys/surveys.controller';
import { SURVEY_SECRET, SurveysService } from '../surveys/surveys.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { ServiceAdminService } from './admin.service';
import { ANSWER_BOT_PORT, SERVICE_PORTAL_PORT } from './ports';
import { PortalService } from './portal.service';
import { QueuesService } from './queues.service';
import { ServiceController } from './service.controller';
import { ServiceLifecycle } from './service.events';
import { ServiceWorkers } from './service.workers';
import { SlaService } from './sla.service';
import './standard-objects';
import { TicketsService } from './tickets.service';

/** Existing tenants predate the service objects: register them once at boot (idempotent upsert). */
@Injectable()
class ServiceMetadataBootstrap implements OnApplicationBootstrap {
  private readonly log = new Logger('ServiceMetadataBootstrap');
  constructor(private readonly db: DbService, private readonly metadata: MetadataService) {}

  onApplicationBootstrap(): void {
    // Background and skipped under tests (as CommerceWiring does): awaiting a sync of every tenant blocked app boot,
    // and test databases hold hundreds of tenants, so every test file's startApp() hit the 120s hook timeout.
    if (process.env.VITEST) return;
    void this.syncMissingTenants();
  }

  private async syncMissingTenants(): Promise<void> {
    try {
      const missing = await rows<{ id: string }>(this.db.ownerDb, sql`select t.id from tenant t where t.status = 'active'
        and not exists (select 1 from object_metadata o where o.tenant_id = t.id and o.api_name = 'ticket')`);
      for (const t of missing) await this.db.withTenantTx(systemContext(t.id), (tx) => this.metadata.syncStandardObjects(tx, t.id));
    } catch (e) {
      this.log.warn(`could not sync service objects for existing tenants: ${(e as Error).message}`);
    }
  }
}

/**
 * W4-3 customer service: business hours, tickets, queues, SLAs, entitlements, macros, knowledge base, surveys, answer bot.
 * Global so that wave 5 can inject the provided ports (BUSINESS_HOURS_PORT, SERVICE_PORTAL_PORT, ANSWER_BOT_PORT) anywhere.
 */
@Global()
@Module({
  imports: [AiModule, WorkflowsModule],
  controllers: [BusinessHoursController, ServiceController, KnowledgeController, SurveysController, PublicSurveysController, PublicFrameOriginsController],
  providers: [
    BusinessHoursService, QueuesService, ServiceAdminService, SlaService, TicketsService, KnowledgeService, KnowledgeInsightsService, KnowledgeAuthoringService, AnswerBotService, SurveysService, SurveyThemesService, PortalService, ServiceLifecycle, ServiceWorkers, ServiceMetadataBootstrap,
    { provide: BUSINESS_HOURS_PORT, useExisting: BusinessHoursService },
    { provide: SERVICE_PORTAL_PORT, useExisting: PortalService },
    { provide: ANSWER_BOT_PORT, useExisting: AnswerBotService },
    { provide: SURVEY_SECRET, useFactory: () => process.env.CAMPAIGN_SECRET ?? process.env.ENCRYPTION_KEY ?? '' },
  ],
  exports: [BUSINESS_HOURS_PORT, SERVICE_PORTAL_PORT, ANSWER_BOT_PORT, BusinessHoursService, TicketsService, KnowledgeService, SlaService, SurveysService],
})
export class ServiceDeskModule {}
