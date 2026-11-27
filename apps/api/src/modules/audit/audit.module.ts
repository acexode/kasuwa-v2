import { Global, Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { AuditConsumer } from './audit.consumer';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

@Global()
@Module({ imports: [UsageModule], controllers: [AuditController], providers: [AuditService, AuditConsumer], exports: [AuditService, AuditConsumer] })
export class AuditModule {}
