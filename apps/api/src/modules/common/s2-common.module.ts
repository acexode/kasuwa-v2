import { Module } from '@nestjs/common';
import { CoreRecordsGateway } from './core-gateway';
import { JobsService } from './jobs.service';
import { LogMailer, MAILER, type Mailer } from './mailer';
import { MAILER as S6_MAILER, type Mailer as S6Mailer } from '../messaging/mailer/mailer';
import { RECORDS_GATEWAY } from './records-gateway';

/** Shared S2 providers. Override `MAILER` (S6) or `RECORDS_GATEWAY` in tests with `Test.overrideProvider`. */
@Module({
  providers: [
    { provide: RECORDS_GATEWAY, useClass: CoreRecordsGateway },
    // S6 delivers (SMTP or log driver per MAIL_DRIVER); the log mailer is only the fallback when S6 is not loaded.
    {
      provide: MAILER,
      inject: [{ token: S6_MAILER, optional: true }],
      useFactory: (s6?: S6Mailer): Mailer => (s6 ? { send: async (m) => { await s6.send({ to: m.to, subject: m.subject, text: m.text, attachments: m.attachments }); } } : new LogMailer()),
    },
    JobsService,
  ],
  exports: [RECORDS_GATEWAY, MAILER, JobsService],
})
export class S2CommonModule {}
