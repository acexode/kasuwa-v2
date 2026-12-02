import { Module } from '@nestjs/common';
import { SubscriptionController, SubscriptionWebhookController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';

/** Needs the global DbService and UsageService. */
@Module({ controllers: [SubscriptionController, SubscriptionWebhookController], providers: [SubscriptionService], exports: [SubscriptionService] })
export class SubscriptionModule {}
