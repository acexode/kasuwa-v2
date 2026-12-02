import { Controller, Get, HttpCode, Ip, Param, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle, ThrottleGuard } from '../../core/auth/guards';
import { OptinService } from './optin.service';

/** The confirm page behind the link in an opt-in request. The token in the URL is the credential. */
@ApiExcludeController()
@Controller('public/optin')
@UseGuards(ThrottleGuard)
export class OptinPublicController {
  constructor(private readonly optin: OptinService) {}

  @Get(':token') @Throttle({ name: 'optin-view', capacity: 30, perMinute: 30 })
  async view(@Param('token') token: string) { return { data: await this.optin.view(token) }; }

  @Post(':token/confirm') @HttpCode(200) @Throttle({ name: 'optin-confirm', capacity: 10, perMinute: 10 })
  async confirm(@Param('token') token: string, @Ip() ip: string) { return { data: await this.optin.confirm(token, { ip }) }; }
}
