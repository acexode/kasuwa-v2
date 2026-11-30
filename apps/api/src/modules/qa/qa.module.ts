import { Module } from '@nestjs/common';
import { TelephonyModule } from '../telephony/telephony.module';
import { QaController } from './qa.controller';
import { QaScheduler } from './qa.scheduler';
import { QaSettingsService } from './qa-settings.service';
import { QaService } from './qa.service';
import { QaReviewService } from './review.service';
import { TranscriptCheckService } from './transcript-check.service';

@Module({ imports: [TelephonyModule], controllers: [QaController], providers: [QaService, QaReviewService, QaSettingsService, QaScheduler, TranscriptCheckService], exports: [QaService] })
export class QaModule {}
