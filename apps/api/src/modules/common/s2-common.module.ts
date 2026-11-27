import { Module } from '@nestjs/common';
import { CoreRecordsGateway } from './core-gateway';
import { JobsService } from './jobs.service';
import { LogMailer, MAILER } from './mailer';
import { RECORDS_GATEWAY } from './records-gateway';

/** Shared S2 providers. Override `MAILER` (S6) or `RECORDS_GATEWAY` in tests with `Test.overrideProvider`. */
@Module({
  providers: [
    { provide: RECORDS_GATEWAY, useClass: CoreRecordsGateway },
    { provide: MAILER, useClass: LogMailer },
    JobsService,
  ],
  exports: [RECORDS_GATEWAY, MAILER, JobsService],
})
export class S2CommonModule {}
