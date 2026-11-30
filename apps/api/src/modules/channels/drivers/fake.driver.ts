import {
  ChannelSendError, type ChannelCapabilities, type ChannelDriver, type ChannelKind, type DriverAccount, type InboundEvent, type OutboundMessage, type RawWebhook, type RemoteTemplate, type SendResult,
} from '../spi';

/**
 * Test driver, bound under provider `fake` for every channel kind. It records sends, can be told to fail, and parses a
 * simple JSON webhook: `{ events: InboundEvent[] }`. The shared secret is `credentials.secret` in `x-fake-secret`.
 */
export class FakeDriver implements ChannelDriver {
  readonly provider = 'fake';
  readonly sent: { acct: DriverAccount; msg: OutboundMessage }[] = [];
  failNext: ChannelSendError | null = null;
  failAlways = false;
  templates: RemoteTemplate[] = [];
  submitted: { acct: DriverAccount; t: { name: string; language: string; category: string; components: unknown } }[] = [];
  submitError: string | null = null;
  mediaBytes = Buffer.from('fake-media');
  private n = 0;

  constructor(
    readonly kind: ChannelKind,
    readonly capabilities: ChannelCapabilities = { templates: true, media: true, interactive: true, readReceipts: true, sessionWindowHours: kind === 'WHATSAPP' || kind === 'MESSENGER' || kind === 'INSTAGRAM' ? 24 : null, maxTextLength: 4096 },
  ) {}

  reset(): void {
    this.sent.length = 0;
    this.failNext = null;
    this.failAlways = false;
    this.n = 0;
  }

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    return !!acct.credentials.secret && req.headers['x-fake-secret'] === acct.credentials.secret;
  }

  handshake(req: RawWebhook, acct: DriverAccount): string | null | 'forbidden' {
    if (req.query['hub.mode'] !== 'subscribe') return null;
    return req.query['hub.verify_token'] === acct.credentials.verifyToken ? (req.query['hub.challenge'] ?? '') : 'forbidden';
  }

  parse(req: RawWebhook): InboundEvent[] {
    return ((req.body as { events?: InboundEvent[] } | null)?.events ?? []).map((e) => ({ ...e }));
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    if (this.failAlways || this.failNext) {
      const e = this.failNext ?? new ChannelSendError('fake failure');
      this.failNext = null;
      throw e;
    }
    this.sent.push({ acct, msg });
    return { externalId: `fake-${acct.id.slice(0, 4)}-${++this.n}`, accepted: true };
  }

  estimateCost(country: string, msg: { segments?: number; category?: string }) {
    // Cheap for NG so least-cost tests can prefer it deterministically.
    return { currency: 'USD', micros: (country === 'NG' ? 1_000 : 5_000) * (msg.segments ?? 1) };
  }

  async submitTemplate(acct: DriverAccount, t: { name: string; language: string; category: string; components: unknown }) {
    if (this.submitError) throw new ChannelSendError(this.submitError);
    this.submitted.push({ acct, t });
    return { externalId: `tpl-${this.submitted.length}`, status: 'PENDING' };
  }

  async syncTemplates(): Promise<RemoteTemplate[]> {
    return this.templates;
  }

  async downloadMedia(): Promise<{ data: Buffer; mimeType: string }> {
    return { data: this.mediaBytes, mimeType: 'image/png' };
  }
}
