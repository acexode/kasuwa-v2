import { Module } from '@nestjs/common';
import { TelephonyModule } from '../telephony/telephony.module';
import { ScriptingController } from './scripting.controller';
import { ScriptingService } from './scripting.service';

@Module({ imports: [TelephonyModule], controllers: [ScriptingController], providers: [ScriptingService], exports: [ScriptingService] })
export class ScriptingModule {}
