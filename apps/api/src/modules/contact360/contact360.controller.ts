import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { ContactProfileService } from './profile.service';
import { FollowService } from './follow.service';
import { ContactFeedService } from './feed.service';
import { DismissInput, NextActionService } from './next-action.service';
import { parse } from '../../core/http/problem';

@ApiTags('contact360')
@Controller()
@TenantRoute()
export class Contact360Controller {
  constructor(private readonly follows: FollowService, private readonly profiles: ContactProfileService, private readonly feed: ContactFeedService, private readonly next: NextActionService) {}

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

  @Get('contacts/:personId/conversations')
  @ApiOperation({ summary: 'WhatsApp, SMS and web chat threads of a contact, with speaker lines and times' })
  async conversations(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Query('limit', new ParseIntPipe({ optional: true })) limit?: number) {
    return { data: await this.feed.threads(ctx, personId, limit) };
  }

  @Get('contacts/:personId/payments')
  @ApiOperation({ summary: 'Payments received against the invoices of a contact' })
  async payments(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Query('limit', new ParseIntPipe({ optional: true })) limit?: number) {
    return { data: await this.feed.payments(ctx, personId, limit) };
  }

  @Post('contacts/:personId/calls/:callId/summary')
  @ApiOperation({ summary: 'Short AI summary of a call from its transcript (null without a transcript or an AI provider)' })
  async callSummary(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Param('callId', ParseUUIDPipe) callId: string) {
    return { data: await this.feed.callSummary(ctx, personId, callId) };
  }

  @Get('contacts/:personId/next-best-action')
  @ApiOperation({ summary: 'The one rule-based suggestion for this contact, from real data (a promise on a call, a reply owed, an overdue invoice)' })
  async nextBestAction(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string) {
    return { data: await this.next.get(ctx, personId) };
  }

  @Post('contacts/:personId/next-best-action/dismiss')
  @ApiOperation({ summary: 'Put the suggestion off ("Not now"): remembered for the caller and this contact' })
  async dismissNextBestAction(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown) {
    return { data: await this.next.dismiss(ctx, personId, parse(DismissInput, body).key) };
  }

  @Post('contacts/:personId/next-best-action/draft')
  @ApiOperation({ summary: 'Words for the suggested message, phrased by AI from the same facts; null when AI is not set up' })
  async draftNextBestAction(@Ctx() ctx: RequestContext, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: unknown) {
    return { data: await this.next.draft(ctx, personId, parse(DismissInput, body).key) };
  }
}
