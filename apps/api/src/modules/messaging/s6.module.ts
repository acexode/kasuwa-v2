import { Global, Module } from '@nestjs/common';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { AccountsService, OAUTH_SERVICE } from '../connected-accounts/accounts.service';
import { ConnectedAccountsController } from '../connected-accounts/connected-accounts.controller';
import { OAuthService, oauthConfigFromEnv } from '../connected-accounts/oauth';
import { BookingService } from '../calendar/booking.service';
import { CalendarController } from '../calendar/calendar.controller';
import { CalendarDriverFactory, CalendarService } from '../calendar/calendar.service';
import { CampaignReportsController } from '../campaigns/reports.controller';
import { CampaignReportsService } from '../campaigns/reports.service';
import { CampaignsController } from '../campaigns/campaigns.controller';
import { CAMPAIGN_SECRET, CampaignsService } from '../campaigns/campaigns.service';
import { EmailDesignController } from '../campaigns/email-design.controller';
import { EmailDesignService } from '../campaigns/email-design.service';
import { UnsubscribeService } from '../campaigns/unsubscribe.service';
import { SECRET_BOX } from '../mail-common/secret-box';
import { BlocklistService } from './blocklist.service';
import { ChannelsService } from './channels.service';
import { ComposerService } from './composer.service';
import { ImportService } from './import.service';
import { MAILER, createMailer, type Mailer } from './mailer/mailer';
import { MessagesService } from './messages.service';
import { MessagingController } from './messaging.controller';
import { ParticipantService } from './participants.service';
import { PublicController } from './public.controller';
import { PushService } from './push.service';
import { S6Workers } from './s6.workers';
import { LogDriver, ResendDriver, SesDriver, type SendingDomainDriver } from './sending-domains/drivers';
import { SendingPolicyService } from './sending-policy.service';
import { SENDING_DOMAIN_DRIVERS, SendingDomainsService } from './sending-domains/sending-domains.service';
import { SharedInboxService } from './shared-inbox.service';
import { DriverFactory } from './sync/driver-factory';
import { SyncService } from './sync/sync.service';
import { TemplatesService } from './templates.service';
import { TrackingService } from './tracking.service';
import { TransactionalMail } from './transactional/transactional';

/**
 * Email, calendar, campaigns. Core providers (DbService, PermissionService, RedisService, EncryptionService)
 * come from the global CoreModule. Exports `MAILER` (the platform `Mailer`), `TransactionalMail`,
 * `ComposerService` and `CampaignsService` for other streams (S2 report delivery, S5 send-email action).
 */
@Global()
@Module({
  controllers: [ConnectedAccountsController, MessagingController, CalendarController, CampaignsController, CampaignReportsController, EmailDesignController, PublicController],
  providers: [
    { provide: SECRET_BOX, useExisting: EncryptionService },
    { provide: OAUTH_SERVICE, useFactory: () => new OAuthService(oauthConfigFromEnv()) },
    { provide: MAILER, useFactory: (): Mailer => createMailer() },
    { provide: CAMPAIGN_SECRET, useFactory: () => process.env.CAMPAIGN_SECRET ?? process.env.ENCRYPTION_KEY ?? '' },
    {
      provide: SENDING_DOMAIN_DRIVERS,
      useFactory: (): Record<string, SendingDomainDriver> => ({
        log: new LogDriver(),
        ...(process.env.RESEND_API_KEY ? { resend: new ResendDriver(process.env.RESEND_API_KEY) } : {}),
        ...(process.env.AWS_SES_ACCESS_KEY ? { ses: new SesDriver({ region: process.env.AWS_SES_REGION ?? 'us-east-1', accessKey: process.env.AWS_SES_ACCESS_KEY, secretKey: process.env.AWS_SES_SECRET_KEY ?? '' }) } : {}),
      }),
    },
    AccountsService, DriverFactory, ParticipantService, ImportService, SyncService, MessagesService, BlocklistService, ChannelsService, ComposerService, TrackingService,
    TemplatesService, SharedInboxService, SendingDomainsService, SendingPolicyService, PushService, TransactionalMail, CalendarDriverFactory, CalendarService, BookingService,
    CampaignsService, CampaignReportsService, EmailDesignService, UnsubscribeService, S6Workers,
  ],
  exports: [MAILER, SendingPolicyService, TransactionalMail, ComposerService, CampaignsService, MessagesService, CalendarService, BookingService, ImportService],
})
export class EmailModule {}
