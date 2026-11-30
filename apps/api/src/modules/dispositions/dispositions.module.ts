import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { TelephonyModule } from '../telephony/telephony.module';
import { DispositionsController } from './dispositions.controller';
import { DispositionsService } from './dispositions.service';

@Module({ imports: [S4Module, TelephonyModule], controllers: [DispositionsController], providers: [DispositionsService], exports: [DispositionsService] })
export class DispositionsModule {}
