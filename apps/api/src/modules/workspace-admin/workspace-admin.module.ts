import { Module } from '@nestjs/common';
import { InstanceAdminController, InstanceAdminGuard, WorkspaceExtrasController } from './workspace-admin.controller';
import { WorkspaceAdminService } from './workspace-admin.service';

/** W5-D: lab toggles, legal settings, workspace deletion and the instance admin console. */
@Module({
  controllers: [WorkspaceExtrasController, InstanceAdminController],
  providers: [WorkspaceAdminService, InstanceAdminGuard],
})
export class WorkspaceAdminModule {}
