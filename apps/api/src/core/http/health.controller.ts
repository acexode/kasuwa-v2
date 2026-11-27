import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { RedisService } from '../redis/redis.module';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly dbs: DbService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async health() {
    const [db, redis] = await Promise.all([
      this.dbs.db.execute(sql`select 1`).then(() => 'ok', () => 'down'),
      this.redis.client.ping().then(() => 'ok', () => 'down'),
    ]);
    return { status: db === 'ok' && redis === 'ok' ? 'ok' : 'degraded', db, redis };
  }
}
