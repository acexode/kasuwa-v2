import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { DataModelModule } from '../metadata-advanced/data-model.module';
import { ChatOpsCommandService } from './chatops-commands.service';
import { ChatOpsEvents } from './chatops-events.service';
import { ChatOpsAdminController, ChatOpsPublicController } from './chatops.controller';
import { ChatOpsService } from './chatops.service';

/** Slack and Microsoft Teams: notifications, approve/reject from the message, `/kasuwa`, per-tenant install records. */
@Module({
  imports: [S4Module, DataModelModule],
  controllers: [ChatOpsAdminController, ChatOpsPublicController],
  providers: [ChatOpsService, ChatOpsCommandService, ChatOpsEvents],
  exports: [ChatOpsService],
})
export class ChatOpsModule {}
