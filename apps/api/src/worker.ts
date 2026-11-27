import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WorkersService } from './core/events/workers.service';

/** Background process: outbox dispatcher, `events` subscribers, maintenance cron. Separate from the HTTP server. */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  app.enableShutdownHooks();
  await app.get(WorkersService).start();
  new Logger('Worker').log('worker running');
}

bootstrap().catch((e) => {
  console.error(e);
  process.exit(1);
});
