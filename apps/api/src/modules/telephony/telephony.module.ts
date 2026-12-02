import { Global, Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { systemContext } from '../../core/request-context/request-context';
import { S4Module } from '../common/s4.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { CallsOverviewService } from './calls-overview.service';
import { CcQueuesService } from './cc-queues.service';
import { CallsService } from './calls.service';
import { CampaignControlService } from './campaign-control.service';
import { CcHub } from './cc-hub';
import { ConnectionsService } from './connections.service';
import { DiallerDriver } from './drivers/dialler.driver';
import { FakeTelephonyDriver } from './drivers/fake.driver';
import { OPEN_TICKETS_PORT, TELEPHONY_PORT, WFM_PORT } from './ports';
import { wfmFromEnv } from './wfm-http.adapter';
import { TELEPHONY_PROVIDERS, type TelephonyProvider } from './provider';
import { RecordingsService } from './recordings.service';
import { RecordsTicketLookup, TelephonyRegistrations } from './registrations';
import { ScreenPopService } from './screen-pop.service';
import './standard-objects';
import { TelephonyPortService } from './telephony-port.service';
import { PortalRecordingController, TelephonyController, TelephonyWebhookController } from './telephony.controller';
import { TranscriptsService } from './transcripts.service';
import { WfmService } from './wfm.service';

/** Tenants created before queue, carrier and wrap time were call fields get them once at boot (idempotent; skipped under tests). */
@Injectable()
class CallFieldsBootstrap implements OnApplicationBootstrap {
  private readonly log = new Logger('CallFieldsBootstrap');
  constructor(private readonly db: DbService, private readonly metadata: MetadataService) {}

  onApplicationBootstrap(): void {
    if (process.env.VITEST) return;
    void this.syncMissingTenants();
  }

  private async syncMissingTenants(): Promise<void> {
    try {
      const missing = await rows<{ id: string }>(this.db.ownerDb, sql`select t.id from tenant t where t.status = 'active'
        and exists (select 1 from object_metadata o where o.tenant_id = t.id and o.api_name = 'call')
        and not exists (select 1 from object_metadata o join field_metadata f on f.object_id = o.id where o.tenant_id = t.id and o.api_name = 'call' and f.api_name = 'wrapSeconds')`);
      for (const t of missing) await this.db.withTenantTx(systemContext(t.id), (tx) => this.metadata.syncStandardObjects(tx, t.id));
    } catch (e) {
      this.log.warn(`could not add call fields for existing tenants: ${(e as Error).message}`);
    }
  }
}

/**
 * W4-6 telephony: the `TelephonyProvider` SPI (dialler + fake drivers), the `call` object, screen-pop, click-to-call,
 * recordings and the signed event webhook. Provides `TELEPHONY_PORT`.
 */
@Global()
@Module({
  imports: [S4Module, WorkflowsModule],
  controllers: [TelephonyController, TelephonyWebhookController, PortalRecordingController],
  providers: [
    { provide: TELEPHONY_PROVIDERS, useFactory: (): Map<string, TelephonyProvider> => new Map<string, TelephonyProvider>([['dialler', new DiallerDriver()], ['fake', new FakeTelephonyDriver()]]) },
    ConnectionsService, CallsService, CallsOverviewService, CcQueuesService, ScreenPopService, RecordingsService, CampaignControlService, TranscriptsService, WfmService, CcHub, TelephonyRegistrations, CallFieldsBootstrap,
    TelephonyPortService, { provide: TELEPHONY_PORT, useExisting: TelephonyPortService },
    { provide: WFM_PORT, useFactory: () => wfmFromEnv() },
    RecordsTicketLookup, { provide: OPEN_TICKETS_PORT, useExisting: RecordsTicketLookup },
  ],
  exports: [TELEPHONY_PORT, WFM_PORT, TELEPHONY_PROVIDERS, ConnectionsService, CallsService, ScreenPopService, RecordingsService, CampaignControlService, TranscriptsService, CcHub, WfmService, CcQueuesService],
})
export class TelephonyModule {}
