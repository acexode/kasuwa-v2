import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { loadConfig } from './core/config/config';
import { WorkersService } from './core/events/workers.service';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await createApp();
  // Dev convenience: run the outbox poller and queue workers in the API process.
  if (config.WORKER_INLINE) await app.get(WorkersService).start();
  await app.listen(config.PORT);
  new Logger('Bootstrap').log(`API listening on http://localhost:${config.PORT}/api/v1 (docs: /api/v1/docs)`);
}

bootstrap().catch((e) => {
  console.error(e);
  process.exit(1);
});
