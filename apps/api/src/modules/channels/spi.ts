/**
 * ChannelProvider SPI. A driver knows one provider's wire format and nothing about tenants, conversations or the
 * database: the channel services own those. Drivers are pure apart from `send` and `syncTemplates`, which take an
 * injectable `fetch` so tests never reach a real provider.
 */
export type ChannelKind = 'WHATSAPP' | 'SMS' | 'WEBCHAT' | 'MESSENGER' | 'INSTAGRAM' | 'TELEGRAM';
export const CHANNEL_KINDS: ChannelKind[] = ['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM'];

/** Why a message is sent. Marketing needs consent; transactional and service replies do not. */
export type SendPurpose = 'marketing' | 'transactional' | 'service';

export type ChannelCapabilities = {
  templates: boolean;
  media: boolean;
  interactive: boolean;
  readReceipts: boolean;
  /** Free-form text is only allowed this many hours after the contact's last inbound message; null = no window. */
  sessionWindowHours: number | null;
  maxTextLength: number;
};

export type Money = { currency: string; /** Millionths of the currency unit (USD 0.0516 = 51600). */ micros: number };

export type MediaRef = { url: string; mimeType: string; filename?: string; caption?: string };
export type InteractiveButton = { id: string; title: string };
export type InteractiveRow = { id: string; title: string; description?: string };
export type Interactive =
  | { type: 'buttons'; body: string; buttons: InteractiveButton[] }
  | { type: 'list'; body: string; buttonLabel: string; rows: InteractiveRow[] };

export type TemplateCall = { name: string; language: string; variables: string[] };

export type OutboundMessage = {
  /** E.164 phone (SMS/WhatsApp) or the channel's own handle (chat id, PSID). */
  to: string;
  text?: string;
  template?: TemplateCall;
  media?: MediaRef[];
  interactive?: Interactive;
  /** SMS route: DND-bypassing transactional route versus the promotional route. */
  route?: 'TRANSACTIONAL' | 'PROMOTIONAL';
  /** Our message id, so providers that echo a reference can be matched back. */
  clientRef: string;
};

export type SendResult = { externalId: string; accepted: true };

export type InboundMedia = { id?: string; url?: string; mimeType?: string; filename?: string; caption?: string };

export type InboundEvent =
  | {
      kind: 'message';
      /** Receiving account identifier (WhatsApp phone-number id, page id) when the provider multiplexes accounts on one webhook. */
      account?: string;
      from: string;
      fromName?: string;
      externalId: string;
      text?: string;
      media?: InboundMedia[];
      /** A tapped button or list row. */
      reply?: { id: string; title: string };
      at: string;
    }
  | { kind: 'status'; account?: string; externalId: string; status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'; error?: string; at: string }
  | { kind: 'template'; name: string; language: string; status: 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED' | 'PENDING'; category?: string }
  | { kind: 'quality'; rating: string };

export type RawWebhook = {
  method: string;
  /** Full public URL the provider called (Twilio signs it). */
  url: string;
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
  rawBody: string;
  body: unknown;
};

export type DriverAccount = {
  id: string;
  identifier: string | null;
  credentials: Record<string, string>;
  config: Record<string, unknown>;
};

export type TemplateSubmission = { name: string; language: string; category: string; components: unknown };
export type SubmittedTemplate = { externalId: string; status: string; category?: string };
export type RemoteTemplate = { name: string; language: string; category: string; status: string; components: unknown; externalId?: string };

export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

export class ChannelSendError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

export interface ChannelDriver {
  readonly provider: string;
  readonly kind: ChannelKind;
  readonly capabilities: ChannelCapabilities;
  /** True when the webhook is authentic (HMAC, shared secret). Providers with no signature rely on the secret URL token. */
  verify(req: RawWebhook, acct: DriverAccount): boolean;
  /** Meta-style subscription handshake: returns the body to echo, or null when the request is not a handshake. */
  handshake?(req: RawWebhook, acct: DriverAccount): string | null | 'forbidden';
  parse(req: RawWebhook, acct: DriverAccount): InboundEvent[];
  send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult>;
  /** Indicative cost of one message to `country` (ISO alpha-2). Never a billing record. */
  estimateCost(country: string, msg: { template?: TemplateCall; category?: string; segments?: number }): Money;
  syncTemplates?(acct: DriverAccount): Promise<RemoteTemplate[]>;
  /** Creates the template with the provider for approval. Throws a ChannelSendError carrying the provider's own message when refused. */
  submitTemplate?(acct: DriverAccount, t: TemplateSubmission): Promise<SubmittedTemplate>;
  /** Fetches inbound media bytes (WhatsApp hands out media ids, not URLs). */
  downloadMedia?(acct: DriverAccount, m: InboundMedia): Promise<{ data: Buffer; mimeType: string }>;
  /** Plain body to answer the provider's webhook with (Twilio wants TwiML, others 200 OK). */
  ack?(): { contentType: string; body: string };
}

/** Registry so tests can bind fake drivers and production binds real ones. */
export class DriverRegistry {
  private readonly drivers = new Map<string, ChannelDriver>();
  register(d: ChannelDriver): void {
    this.drivers.set(`${d.kind}:${d.provider}`, d);
  }
  get(kind: ChannelKind, provider: string): ChannelDriver | undefined {
    return this.drivers.get(`${kind}:${provider}`);
  }
  require(kind: ChannelKind, provider: string): ChannelDriver {
    const d = this.get(kind, provider);
    if (!d) throw new ChannelSendError(`No ${kind} driver named "${provider}"`);
    return d;
  }
  providers(kind?: ChannelKind): { kind: ChannelKind; provider: string }[] {
    return [...this.drivers.values()].filter((d) => !kind || d.kind === kind).map((d) => ({ kind: d.kind, provider: d.provider }));
  }
}
