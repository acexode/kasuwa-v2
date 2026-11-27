import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { FEATURE_MODULES } from './modules';

@Module({ imports: [CoreModule, ...FEATURE_MODULES] })
export class AppModule {}
