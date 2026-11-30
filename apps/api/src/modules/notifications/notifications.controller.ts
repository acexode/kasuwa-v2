import { Body, Controller, Delete, Get, HttpCode, Post, Put, Query, Headers } from '@nestjs/common';
import { getRequestContext } from '../../core/request-context/request-context';
import { TenantRoute } from '../common/foundation';
import { vapidFromEnv } from './delivery';
import { NOTIFICATION_CHANNELS, NotificationService, type NotificationChannel } from './notifications.service';

@Controller('notifications')
@TenantRoute()
export class NotificationsController {
  constructor(private readonly svc: NotificationService) {}

  @Get()
  async list(@Query('unreadOnly') unreadOnly?: string, @Query('limit') limit?: string, @Query('before') before?: string) {
    const ctx = getRequestContext();
    return { data: await this.svc.list(ctx, { unreadOnly: unreadOnly === 'true', limit: limit ? Number(limit) : undefined, before }), unreadCount: await this.svc.unreadCount(ctx) };
  }

  @Get('unread-count')
  async unread() {
    return { data: { count: await this.svc.unreadCount(getRequestContext()) } };
  }

  @Post('read')
  @HttpCode(200)
  async read(@Body() body: { ids: string[] }) {
    return { data: { updated: await this.svc.markRead(getRequestContext(), body.ids ?? []) } };
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll() {
    return { data: { updated: await this.svc.markAllRead(getRequestContext()) } };
  }

  @Get('preferences')
  async prefs() {
    return { data: await this.svc.getPreferences(getRequestContext()) };
  }

  @Put('preferences')
  @HttpCode(204)
  async setPref(@Body() body: { type: string; channel: NotificationChannel; enabled: boolean }) {
    if (!NOTIFICATION_CHANNELS.includes(body.channel)) throw new Error('Unknown channel');
    await this.svc.setPreference(getRequestContext(), body.type, body.channel, !!body.enabled);
  }

  /** The browser needs this key to create a push subscription. */
  @Get('push/key')
  key() {
    return { data: { publicKey: vapidFromEnv()?.publicKey ?? null } };
  }

  @Post('push/subscribe')
  @HttpCode(204)
  async subscribe(@Body() body: { endpoint: string; keys: { p256dh: string; auth: string } }, @Headers('user-agent') ua?: string) {
    await this.svc.subscribePush(getRequestContext(), body, ua);
  }

  @Delete('push/subscribe')
  @HttpCode(204)
  async unsubscribe(@Body() body: { endpoint: string }) {
    await this.svc.unsubscribePush(getRequestContext(), body.endpoint);
  }

  /** The web app calls this every ~20s while a tab is visible; it suppresses push for that member. */
  @Post('presence')
  @HttpCode(204)
  async presence() {
    await this.svc.heartbeat(getRequestContext());
  }
}
