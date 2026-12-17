import { Inject, Injectable, Module, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { Worker } from 'bullmq';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { PermissionService } from '../../core/permissions/permission.service';
import { FIELD_READ_POLICY } from '../timeline/timeline.service';
import { startReminderWorker } from '../activities/reminder-queue';
import { TasksService } from '../activities/tasks.service';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { RequestContext } from '../../core/request-context/request-context';
import { APP_CONFIG, type AppConfig } from '../../core/config/config';
import { ActivitiesModuleControllers, ActivitiesProviders } from './s4.parts';
import { FILES_OPTIONS, type FilesOptions } from '../files/files.service';
import { LocalDiskStorage, S3Storage, STORAGE_DRIVER, type StorageDriver } from '../files/storage';
import { RedisPresence, vapidFromEnv, WebPushSender } from '../notifications/delivery';
import { PRESENCE_STORE, PUSH_SENDER } from '../notifications/notifications.service';
import { BullReminderScheduler } from '../activities/reminder-queue';
import { REMINDER_SCHEDULER } from '../activities/tasks.service';
import webpush from 'web-push';

/** Task-reminder consumer, registered with core's `WorkerRegistry` (worker process, or the API when WORKER_INLINE=true). */
@Injectable()
export class S4Workers implements OnModuleInit, OnApplicationShutdown {
  private worker?: Worker;
  constructor(private readonly tasks: TasksService, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly workers: WorkerRegistry) {}
  onModuleInit(): void {
    this.workers.register({ name: 's4-reminders', start: () => this.start(), stop: () => this.stop() });
  }
  start(): void {
    this.worker ??= startReminderWorker(this.config.REDIS_URL, this.tasks);
  }
  async stop(): Promise<void> {
    const w = this.worker;
    this.worker = undefined;
    await w?.close();
  }
  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }
}

/**
 * Aggregates every S4 provider and controller. Import this once in the app module.
 * Requires the foundation's global `DbService` provider and `APP_CONFIG`.
 */
@Module({
  controllers: ActivitiesModuleControllers,
  providers: [
    ...ActivitiesProviders,
    S4Workers,
    {
      provide: FIELD_READ_POLICY,
      inject: [PermissionService],
      useFactory: (p: PermissionService) => ({ readableFields: (ctx: RequestContext, object: string) => p.readableFields(ctx, object) }),
    },
    {
      provide: STORAGE_DRIVER,
      inject: [APP_CONFIG],
      useFactory: (_c: AppConfig): StorageDriver => {
        const env = process.env;
        if (env.S3_BUCKET) {
          return new S3Storage({
            bucket: env.S3_BUCKET, region: env.S3_REGION ?? 'auto', endpoint: env.S3_ENDPOINT, forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
            accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          });
        }
        return new LocalDiskStorage(env.FILE_STORAGE_DIR ?? join(process.cwd(), '.data', 'files'));
      },
    },
    {
      provide: FILES_OPTIONS,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig): FilesOptions => ({
        spoolDir: process.env.FILE_SPOOL_DIR ?? join(tmpdir(), 'kasuwa-upload-spool'),
        signingSecret: c.ENCRYPTION_KEY,
      }),
    },
    { provide: PRESENCE_STORE, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new RedisPresence(c.REDIS_URL) },
    {
      provide: PUSH_SENDER,
      useFactory: () => {
        const v = vapidFromEnv();
        if (!v) return undefined;
        webpush.setVapidDetails(v.subject, v.publicKey, v.privateKey);
        return new WebPushSender(v);
      },
    },
    { provide: REMINDER_SCHEDULER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new BullReminderScheduler(c.REDIS_URL) },
  ],
  exports: [...ActivitiesProviders, STORAGE_DRIVER, S4Workers, PUSH_SENDER, PRESENCE_STORE, REMINDER_SCHEDULER],
})
export class S4Module {}
