import { Global, Inject, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import type { ConnectionOptions } from 'bullmq';
import { Redis, RedisOptions } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';

/** Connection options usable by ioredis and BullMQ (BullMQ needs `maxRetriesPerRequest: null`). */
export function redisOptions(url: string): RedisOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null,
  };
}

@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;
  private readonly extra: Redis[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.client = new Redis({ ...redisOptions(config.REDIS_URL), maxRetriesPerRequest: 3 });
    this.client.on('error', () => undefined);
  }

  /** A dedicated connection (pub/sub subscribers, BullMQ). Closed on shutdown. */
  duplicate(): Redis {
    const c = new Redis(redisOptions(this.config.REDIS_URL));
    c.on('error', () => undefined);
    this.extra.push(c);
    return c;
  }

  /** Connection options for BullMQ queues and workers. */
  get options(): ConnectionOptions {
    // bullmq bundles its own ioredis typings; the options object is structurally identical.
    return redisOptions(this.config.REDIS_URL) as unknown as ConnectionOptions;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.extra, this.client].map((c) => c.quit()));
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
