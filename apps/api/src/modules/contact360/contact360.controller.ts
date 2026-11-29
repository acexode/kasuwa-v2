import { Controller, Delete, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { ContactProfileService } from './profile.service';
import { FollowService } from './follow.service';

@ApiTags('contact360')
@Controller()
@TenantRoute()
export class Contact360Controller {
  constructor(private readonly follows: FollowService, private readonly profiles: ContactProfileService) {}

  @Get('records/:object/:id/follow')
  @ApiOperation({ summary: 'Whether the caller follows this record, and how many people do' })
  async followStatus(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.follows.status(ctx, object, id) };
  }

  @Put('records/:object/:id/follow')
  @ApiOperation({ summary: 'Follow a record: its activity is sent to the caller as notifications' })
  async follow(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.follows.follow(ctx, object, id) };
  }

  @Delete('records/:object/:id/follow')
  @ApiOperation({ summary: 'Stop following a record' })
  async unfollow(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.follows.unfollow(ctx, object, id) };
  }

  @Get('contacts/:personId/profile')
  @ApiOperation({ summary: 'Header facts of a contact: VIP tag, customer since, DND and language' })
  async profile(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string) {
    return { data: await this.profiles.profile(ctx, personId) };
  }
}
