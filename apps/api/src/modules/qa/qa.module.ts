import { Module } from '@nestjs/common';
import { TelephonyModule } from '../telephony/telephony.module';
import { QaController } from './qa.controller';
import { QaService } from './qa.service';

@Module({ imports: [TelephonyModule], controllers: [QaController], providers: [QaService], exports: [QaService] })
export class QaModule {}
