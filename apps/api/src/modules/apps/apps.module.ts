import { Module, OnApplicationShutdown, OnModuleInit, Injectable, Logger } from '@nestjs/common';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { resolve } from 'node:path';
import { AppsController, MarketplaceController } from './http/apps.controller';
import { AppSecretsService } from './secrets.service';
import { RegistryService } from './registry.service';
import { ManifestSyncService } from './sync/manifest-sync.service';
import { VariablesService } from './variables.service';
import { FunctionService } from './function.service';
import { InlineAppJobQueue, LifecycleService, APPS_JOB_QUEUE } from './lifecycle.service';
import { HooksService, ManifestWebhookHandler } from './hooks.service';
import { ManifestUiHandler } from './sync/ui-collections';
import { S4Module } from '../common/s4.module';
import { ViewsModule } from '../views/views.module';
import { WiringModule } from '../wiring/wiring.module';
import { TriggerService } from './trigger.service';
import { MarketplaceService } from './marketplace/marketplace.service';
import { FUNCTION_RUNTIME } from './runtime/function-runtime';
import { IsolatedVmRuntime } from './runtime/isolated-vm-runtime';
import { CoreRecordsPort, AppEventSubscriber } from './core-ports';
import { SqlBillingPort, SqlTimelinePort } from './defaults';
import { UsageBillingPort } from './billing-port';
import { GatewayAppAiPort, S6MessagingIngestPort } from '../wiring/ports';
import { APPS_AI_PORT, APPS_COLLECTION_HANDLERS, APPS_BILLING_PORT, APPS_MESSAGING_PORT, APPS_RECORDS_PORT, APPS_TIMELINE_PORT } from './ports';

/**
 * Background loops: per-minute cron triggers and the hourly marketplace sync, registered with core's `WorkerRegistry`
 * (worker process, or the API when WORKER_INLINE=true). Off unless APPS_SCHEDULER=true.
 */
@Injectable()
export class AppsScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('AppsScheduler');
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly triggers: TriggerService, private readonly market: MarketplaceService, private readonly workers: WorkerRegistry) {}

  onModuleInit(): void {
    this.workers.register({ name: 's8-apps-scheduler', start: () => this.start(), stop: () => this.stop() });
  }

  start(): void {
    if (process.env.APPS_SCHEDULER !== 'true' || this.timers.length) return;
    const bundledDir = process.env.BUNDLED_APPS_DIR ?? resolve(process.cwd(), '../examples');
    void this.market.syncBundled(bundledDir, { featured: ['hello-world'] }).catch((e) => this.log.warn(String(e)));
    const sync = () => this.market.syncNpm().catch((e) => this.log.warn(`npm sync: ${(e as Error).message}`));
    void sync();
    this.timers.push(setInterval(sync, 3600_000));
    this.timers.push(setInterval(() => {
      const at = new Date(); at.setUTCSeconds(0, 0);
      void this.triggers.tenantsWithCron().then((ts) => Promise.all(ts.map((t) => this.triggers.tickCron(t, at)))).catch((e) => this.log.warn(String(e)));
    }, 60_000));
    for (const t of this.timers) t.unref();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  onApplicationShutdown(): void { this.stop(); }
}

@Module({
  // WiringModule is global (binds every cross-module port); it is imported here, last in FEATURE_MODULES, so the full app always loads it.
  imports: [ViewsModule, S4Module, WiringModule],
  controllers: [AppsController, MarketplaceController],
  providers: [
    AppSecretsService, RegistryService, ManifestSyncService, VariablesService, FunctionService, LifecycleService, TriggerService, MarketplaceService, AppsScheduler,
    InlineAppJobQueue, HooksService, ManifestWebhookHandler, ManifestUiHandler,
    { provide: APPS_COLLECTION_HANDLERS, useFactory: (w: ManifestWebhookHandler, ui: ManifestUiHandler) => [w, ui], inject: [ManifestWebhookHandler, ManifestUiHandler] },
    { provide: APPS_JOB_QUEUE, useExisting: InlineAppJobQueue },
    { provide: FUNCTION_RUNTIME, useClass: IsolatedVmRuntime },
    { provide: APPS_RECORDS_PORT, useClass: CoreRecordsPort },
    AppEventSubscriber,
    { provide: APPS_AI_PORT, useClass: GatewayAppAiPort },
    { provide: APPS_MESSAGING_PORT, useClass: S6MessagingIngestPort },
    { provide: APPS_TIMELINE_PORT, useClass: SqlTimelinePort },
    SqlBillingPort,
    { provide: APPS_BILLING_PORT, useClass: UsageBillingPort },
  ],
  exports: [HooksService, RegistryService, LifecycleService, FunctionService, TriggerService, MarketplaceService, VariablesService],
})
export class AppsModule {}
