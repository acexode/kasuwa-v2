import 'reflect-metadata';
import { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { ProblemFilter } from './core/http/problem.filter';
import { runWithContextHolder } from './core/request-context/request-context';

export const API_PREFIX = 'api/v1';

/** Builds the configured HTTP app (used by main.ts and by integration tests). */
export async function createApp(opts: { logger?: LogLevel[] | false } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: opts.logger ?? ['log', 'warn', 'error'], rawBody: true });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // No frame/CSP headers here: public forms and booking pages are meant to be embedded on customer sites.
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    next();
  });
  app.setGlobalPrefix(API_PREFIX);
  app.use(cookieParser());
  // AsyncLocalStorage holder so getRequestContext() works anywhere below a guarded route.
  app.use((_req: unknown, _res: unknown, next: () => void) => runWithContextHolder(next));
  app.useGlobalFilters(new ProblemFilter());
  app.enableShutdownHooks();

  // The API reference is a map of every route: keep it off in production unless asked for.
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_API_DOCS !== 'true') return app;
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Kasuwa API')
      .setDescription('Generic records API, metadata API, auth and events. Errors are RFC 7807 problem+json.')
      .setVersion('0.1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Kasuwa-Tenant' }, 'tenant')
      .build(),
  );
  SwaggerModule.setup('docs', app, doc, { useGlobalPrefix: true, jsonDocumentUrl: 'openapi.json' });
  return app;
}
