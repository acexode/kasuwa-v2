import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { S4Module } from '../common/s4.module';
import { ChatbotsController } from '../chatbots/chatbots.controller';
import { ChatbotsService } from '../chatbots/chatbots.service';
import { ConversationsService } from '../inbox/conversations.service';
import { InboxController } from '../inbox/inbox.controller';
import { InboxEvents } from '../inbox/inbox-events';
import { InboxTickService } from '../inbox/inbox-tick.service';
import { InboxService } from '../inbox/inbox.service';
import '../inbox/standard-objects';
import { RoutingController } from '../routing/routing.controller';
import { RoutingService } from '../routing/routing.service';
import { UssdController } from '../ussd/ussd.controller';
import { UssdService } from '../ussd/ussd.service';
import { WorkflowsModule } from '../workflows/workflows.module';
import { ChannelAccountsService, DRIVER_REGISTRY } from './accounts.service';
import { ChannelsController, MetaOAuthController } from './channels.controller';
import { MetaOAuthService } from './meta-oauth.service';
import { createDriverRegistry } from './drivers';
import { InboundService } from './inbound.service';
import { WorkspaceSmsCodeSender } from './otp-sms.service';
import { CHANNEL_SEND_PORT } from './ports';
import { OmnichannelPublicController } from './public.controller';
import { OmnichannelRegistrations } from './registrations';
import { ChannelSendService } from './send.service';
import { WebchatService } from './webchat.service';

/** Test-only fake drivers (and the log SMS driver) are reachable through these tokens. */
export const FAKE_DRIVERS = Symbol('CHANNEL_FAKE_DRIVERS');
export const LOG_SMS_DRIVER = Symbol('CHANNEL_LOG_SMS_DRIVER');

const bundle = createDriverRegistry({ fake: process.env.NODE_ENV === 'test' || process.env.KASUWA_FAKE_CHANNELS === 'true' });

/**
 * W4-5 omnichannel inbox: channels (WhatsApp, SMS, web chat, social), conversations, routing, SLAs, chatbots, USSD.
 * Provides `CHANNEL_SEND_PORT`. Consumes `CONSENT_PORT`, `BUSINESS_HOURS_PORT`, `LEAD_PORT` and `ANSWER_BOT_PORT` when a
 * wave-5 module binds them (see channels/README.md); each has a safe fallback.
 */
@Module({
  imports: [WorkflowsModule, S4Module],
  controllers: [ChannelsController, MetaOAuthController, InboxController, RoutingController, ChatbotsController, UssdController, OmnichannelPublicController],
  providers: [
    { provide: DRIVER_REGISTRY, useValue: bundle.registry },
    { provide: FAKE_DRIVERS, useValue: bundle.fakes },
    { provide: LOG_SMS_DRIVER, useValue: bundle.log },
    ChannelAccountsService, MetaOAuthService, WorkspaceSmsCodeSender, ChannelSendService, { provide: CHANNEL_SEND_PORT, useExisting: ChannelSendService },
    InboxEvents, ConversationsService, InboxService, InboxTickService, RoutingService, InboundService, WebchatService, ChatbotsService, UssdService, OmnichannelRegistrations,
  ],
  exports: [CHANNEL_SEND_PORT, WorkspaceSmsCodeSender, ChannelSendService, ChannelAccountsService, ConversationsService, RoutingService, InboundService, InboxService, InboxTickService, FAKE_DRIVERS, LOG_SMS_DRIVER],
})
export class OmnichannelModule implements NestModule {
  /** The widget runs on customers' websites, so the public web chat API answers cross-origin calls (no cookies are involved). */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((req: Request, res: Response, next: NextFunction) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'content-type,x-webchat-session,x-file-name');
        res.setHeader('Access-Control-Max-Age', '86400');
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
        next();
      })
      .forRoutes({ path: 'public/webchat/{*splat}', method: RequestMethod.ALL });
  }
}
