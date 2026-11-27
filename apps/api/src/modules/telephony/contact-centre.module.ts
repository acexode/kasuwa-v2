import { Module } from '@nestjs/common';
import { DispositionsModule } from '../dispositions/dispositions.module';
import { QaModule } from '../qa/qa.module';
import { ScriptingModule } from '../scripting/scripting.module';
import { WallboardsModule } from '../wallboards/wallboards.module';
import { TelephonyModule } from './telephony.module';

/** W4-6 contact centre: the single entry in `FEATURE_MODULES`. See `telephony/README.md`. */
@Module({ imports: [TelephonyModule, DispositionsModule, ScriptingModule, QaModule, WallboardsModule] })
export class ContactCentreModule {}
