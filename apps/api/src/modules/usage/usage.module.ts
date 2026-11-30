import { Global, Module, OnApplicationShutdown, Inject } from '@nestjs/common';
import type Redis from 'ioredis';
import { UsageController } from './usage.controller';
import { UsageService } from './usage.service';
import { S7_REDIS, createRedis } from './redis';

/** Global so any stream can inject `UsageService` without importing this module. Requires the foundation's `DbService`. */
@Global()
@Module({
  controllers: [UsageController],
  providers: [UsageService, { provide: S7_REDIS, useFactory: () => createRedis() }],
  exports: [UsageService, S7_REDIS],
})
export class UsageModule implements OnApplicationShutdown {
  constructor(@Inject(S7_REDIS) private readonly redis: Redis) {}
  async onApplicationShutdown() {
    this.redis.disconnect();
  }
}
