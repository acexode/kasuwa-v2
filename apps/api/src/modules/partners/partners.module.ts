import { MiddlewareConsumer, Module, NestModule, OnApplicationShutdown, OnModuleInit, Logger, Injectable } from '@nestjs/common';
import { raw } from 'express';
import { MAX_PORTAL_UPLOAD_BYTES } from '../portal/portal-customer.service';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { S4Module } from '../common/s4.module';
import { DealRegistrationService } from './deal-registrations.service';
import { LeadDistributionService } from './lead-distribution.service';
import { MdfService } from './mdf.service';
import { PartnerNotifier } from './partner-notifier';
import { PartnerPortalService } from './partner-portal.service';
import { PartnerPortalController, PartnersAdminController } from './partners.controller';
import './standard-objects';

/** Time-based partner jobs, every 5 minutes: protection windows lapse and unanswered lead offers move on. */
@Injectable()
export class PartnersScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('PartnersScheduler');
  private timer?: NodeJS.Timeout;

  constructor(private readonly workers: WorkerRegistry, private readonly dbs: DbService, private readonly deals: DealRegistrationService, private readonly leads: LeadDistributionService) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w48-partners', start: () => this.start(), stop: () => this.stop() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 5 * 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<void> {
    const tenants = await rows<{ id: string }>(this.dbs.ownerDb, sql`select id from tenant where status = 'active'`);
    for (const t of tenants) {
      try {
        await this.deals.expireDue(t.id);
        await this.leads.expireDue(t.id);
      } catch (e) {
        this.log.error(`partner jobs failed for tenant ${t.id}: ${(e as Error).message}`);
      }
    }
  }

  onApplicationShutdown(): void {
    this.stop();
  }
}

@Module({
  imports: [S4Module],
  controllers: [PartnersAdminController, PartnerPortalController],
  providers: [DealRegistrationService, MdfService, LeadDistributionService, PartnerPortalService, PartnerNotifier, PartnersScheduler],
  exports: [LeadDistributionService, DealRegistrationService],
})
export class PartnersModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Proof files arrive as raw bytes; the global JSON parser ignores this content type.
    consumer.apply(raw({ type: 'application/octet-stream', limit: MAX_PORTAL_UPLOAD_BYTES })).forRoutes('portal/partner/mdf-files');
  }
}
