import { Global, Module } from '@nestjs/common';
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
import { OPEN_TICKETS_PORT, TELEPHONY_PORT } from './ports';
import { TELEPHONY_PROVIDERS, type TelephonyProvider } from './provider';
import { RecordingsService } from './recordings.service';
import { RecordsTicketLookup, TelephonyRegistrations } from './registrations';
import { ScreenPopService } from './screen-pop.service';
import './standard-objects';
import { TelephonyPortService } from './telephony-port.service';
import { PortalRecordingController, TelephonyController, TelephonyWebhookController } from './telephony.controller';
import { TranscriptsService } from './transcripts.service';
import { WfmService } from './wfm.service';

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
    ConnectionsService, CallsService, CallsOverviewService, CcQueuesService, ScreenPopService, RecordingsService, CampaignControlService, TranscriptsService, WfmService, CcHub, TelephonyRegistrations,
    TelephonyPortService, { provide: TELEPHONY_PORT, useExisting: TelephonyPortService },
    RecordsTicketLookup, { provide: OPEN_TICKETS_PORT, useExisting: RecordsTicketLookup },
  ],
  exports: [TELEPHONY_PORT, TELEPHONY_PROVIDERS, ConnectionsService, CallsService, ScreenPopService, RecordingsService, CampaignControlService, TranscriptsService, CcHub, WfmService, CcQueuesService],
})
export class TelephonyModule {}
