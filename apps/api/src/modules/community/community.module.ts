import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { CommunityAdminController, CommunityPortalController, CommunityPublicController } from './community.controller';
import { CommunityService } from './community.service';
import './standard-objects';

@Module({
  imports: [S4Module],
  controllers: [CommunityPublicController, CommunityPortalController, CommunityAdminController],
  providers: [CommunityService],
  exports: [CommunityService],
})
export class CommunityModule {}
