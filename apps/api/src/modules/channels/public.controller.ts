import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { UssdService } from '../ussd/ussd.service';
import { InboundService } from './inbound.service';
import { badRequest } from '../../core/http/problem';
import { MAX_FILE_BYTES, WebchatService } from './webchat.service';

const single = (v: unknown): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined);

/**
 * Unauthenticated endpoints, all of them public by design:
 *  - provider webhooks (`/public/channels/:token`): the URL token selects the account and the driver verifies the provider's
 *    signature (Meta HMAC, Twilio HMAC, Telegram secret header); providers with no signature rely on the secret token
 *  - USSD callbacks (`/public/ussd/:token`)
 *  - the web chat widget (`/public/webchat/...`): per-visitor session tokens, rate limited, CORS-open
 */
@ApiExcludeController()
@Controller('public')
export class OmnichannelPublicController {
  constructor(private readonly inbound: InboundService, private readonly ussd: UssdService, private readonly webchat: WebchatService) {}

  private raw(req: Request): Parameters<InboundService['handleWebhook']>[1] {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody?.toString('utf8') ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const proto = single(req.headers['x-forwarded-proto']) ?? req.protocol;
    const host = single(req.headers['x-forwarded-host']) ?? req.get('host') ?? '';
    return {
      method: req.method, url: `${proto}://${host}${req.originalUrl}`, rawBody, body: req.body,
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, single(v)])),
      query: Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, single(v)])),
    };
  }

  private reply(res: Response, r: { status: number; contentType: string; body: string }): void {
    res.status(r.status).type(r.contentType).send(r.body);
  }

  @Get('channels/:token')
  async verify(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    this.reply(res, await this.inbound.handleWebhook(token, this.raw(req)));
  }

  @Post('channels/:token')
  @HttpCode(200)
  async webhook(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    const r = await this.inbound.handleWebhook(token, this.raw(req));
    this.reply(res, r);
    // Post-processing continues after the provider has its answer.
    void r.after;
  }

  @Post('ussd/:token')
  @HttpCode(200)
  async ussdHop(@Param('token') token: string, @Body() body: Record<string, string>, @Res() res: Response) {
    res.type('text/plain').send(await this.ussd.handle(token, body ?? {}));
  }

  // ---- web chat widget ------------------------------------------------------------------------------------------------

  @Get('webchat/:token/config')
  async config(@Param('token') token: string, @Req() req: Request) {
    return { data: await this.webchat.config(token, req.ip ?? 'unknown') };
  }

  @Post('webchat/:token/sessions')
  async start(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    return { data: await this.webchat.start(token, body, req.ip ?? 'unknown') };
  }

  @Post('webchat/:token/offline')
  async offline(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    return { data: await this.webchat.offline(token, body, req.ip ?? 'unknown') };
  }

  @Get('webchat/messages')
  async messages(@Headers('x-webchat-session') session: string | undefined, @Query('after') after?: string) {
    return { data: await this.webchat.messages(session, after) };
  }

  @Post('webchat/messages')
  async post(@Headers('x-webchat-session') session: string | undefined, @Body() body: unknown, @Req() req: Request) {
    return { data: await this.webchat.post(session, body, req.ip ?? 'unknown') };
  }

  /** Raw upload (the JSON body parser caps bodies at 100 KB):  header, the file's own content type. */
  @Post('webchat/files')
  async upload(@Headers('x-webchat-session') session: string | undefined, @Headers('x-file-name') name: string | undefined, @Req() req: Request) {
    const mimeType = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!.trim();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_FILE_BYTES) throw badRequest('Files must be 5 MB or smaller');
      chunks.push(chunk);
    }
    return { data: await this.webchat.upload(session, { name: decodeURIComponent(name ?? 'file'), mimeType, data: Buffer.concat(chunks) }, req.ip ?? 'unknown') };
  }
}
