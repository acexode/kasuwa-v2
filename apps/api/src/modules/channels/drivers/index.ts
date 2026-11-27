import { DriverRegistry, type ChannelCapabilities, type ChannelDriver, type InboundEvent, type SendResult } from '../spi';
import { FakeDriver } from './fake.driver';
import { instagramDriver, messengerDriver, TelegramDriver } from './social.drivers';
import { AfricasTalkingDriver, LogSmsDriver, TermiiDriver, TwilioDriver } from './sms.drivers';
import { WhatsAppCloudDriver } from './whatsapp.driver';

/** Web chat has no carrier: the widget pulls messages from the API, so "sending" only has to succeed. */
export class WebchatDriver implements ChannelDriver {
  readonly provider = 'webchat';
  readonly kind = 'WEBCHAT' as const;
  readonly capabilities: ChannelCapabilities = { templates: false, media: true, interactive: true, readReceipts: false, sessionWindowHours: null, maxTextLength: 4000 };
  verify(): boolean { return true; }
  parse(): InboundEvent[] { return []; }
  async send(_a: unknown, msg: { clientRef: string }): Promise<SendResult> { return { externalId: `wc-${msg.clientRef}`, accepted: true }; }
  estimateCost() { return { currency: 'USD', micros: 0 }; }
}

export function createDriverRegistry(opts: { fake?: boolean } = {}): { registry: DriverRegistry; log: LogSmsDriver; fakes: Map<string, FakeDriver> } {
  const registry = new DriverRegistry();
  const log = new LogSmsDriver();
  for (const d of [new WhatsAppCloudDriver(), new AfricasTalkingDriver(), new TermiiDriver(), new TwilioDriver(), log, new WebchatDriver(), messengerDriver(), instagramDriver(), new TelegramDriver()]) registry.register(d);
  const fakes = new Map<string, FakeDriver>();
  if (opts.fake) {
    for (const kind of ['WHATSAPP', 'SMS', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM', 'WEBCHAT'] as const) {
      const f = new FakeDriver(kind);
      fakes.set(kind, f);
      registry.register(f);
    }
  }
  return { registry, log, fakes };
}
