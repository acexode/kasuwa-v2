import { Module } from '@nestjs/common';
import { TelephonyModule } from '../telephony/telephony.module';
import { QaController } from './qa.controller';
import { QaScheduler } from './qa.scheduler';
import { QaService } from './qa.service';

@Module({ imports: [TelephonyModule], controllers: [QaController], providers: [QaService, QaScheduler], exports: [QaService] })
export class QaModule {}
