import { createHmac } from 'node:crypto';
import { smsCost, smsSegments } from '../costs';
import {
  ChannelSendError, type ChannelCapabilities, type ChannelDriver, type DriverAccount, type FetchFn, type InboundEvent, type OutboundMessage, type RawWebhook, type SendResult,
} from '../spi';
import { defaultFetch, formBody, readJson, safeEqual } from './util';

const SMS_CAPS: ChannelCapabilities = { templates: false, media: false, interactive: false, readReceipts: false, sessionWindowHours: null, maxTextLength: 1600 };

const textOf = (m: OutboundMessage): string => {
  if (!m.text) throw new ChannelSendError('SMS needs text');
  return m.text;
};

/** Africa's Talking. No webhook signature exists, so the unguessable URL token is the credential (plus an optional `?secret=`). */
export class AfricasTalkingDriver implements ChannelDriver {
  readonly provider = 'africastalking';
  readonly kind = 'SMS' as const;
  readonly capabilities = SMS_CAPS;
  constructor(private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    const secret = acct.credentials.webhookSecret;
    return !secret || safeEqual(req.query.secret ?? '', secret);
  }

  parse(req: RawWebhook): InboundEvent[] {
    const f = formBody(req);
    const at = f.date ? new Date(f.date.replace(' ', 'T') + (/Z|[+-]\d\d/.test(f.date) ? '' : 'Z')).toISOString() : new Date().toISOString();
    // Delivery report: id + status, no text. Inbound: from + text.
    if (f.status && f.id && !f.text) {
      const s = f.status.toLowerCase();
      const status = s === 'success' ? 'DELIVERED' : s === 'sent' || s === 'buffered' || s === 'submitted' ? 'SENT' : 'FAILED';
      return [{ kind: 'status', externalId: f.id, status, error: status === 'FAILED' ? (f.failureReason ?? f.status) : undefined, at: new Date().toISOString() }];
    }
    if (f.from && f.text !== undefined && f.id) return [{ kind: 'message', account: f.to, from: f.from, externalId: f.id, text: f.text, at }];
    return [];
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const { apiKey, username } = acct.credentials;
    if (!apiKey || !username) throw new ChannelSendError("Africa's Talking account needs apiKey and username");
    const host = acct.config.sandbox === true || username === 'sandbox' ? 'api.sandbox.africastalking.com' : 'api.africastalking.com';
    const form = new URLSearchParams({ username, to: msg.to, message: textOf(msg), enqueue: '1' });
    if (acct.identifier) form.set('from', acct.identifier);
    const res = await this.http(`https://${host}/version1/messaging`, { method: 'POST', headers: { apiKey, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    const j = await readJson(res);
    if (!res.ok) throw new ChannelSendError(`Africa's Talking error ${res.status}`, res.status >= 500);
    const r = ((j.SMSMessageData as { Recipients?: { statusCode: number; status: string; messageId: string }[] } | undefined)?.Recipients ?? [])[0];
    if (!r || r.statusCode < 100 || r.statusCode > 102) throw new ChannelSendError(`Africa's Talking rejected the message: ${r?.status ?? 'no recipient result'}`);
    return { externalId: r.messageId, accepted: true };
  }

  estimateCost(country: string, msg: { segments?: number }) {
    return smsCost(this.provider, country, msg.segments ?? 1);
  }
}

export class TermiiDriver implements ChannelDriver {
  readonly provider = 'termii';
  readonly kind = 'SMS' as const;
  readonly capabilities = SMS_CAPS;
  constructor(private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    const secret = acct.credentials.webhookSecret;
    return !secret || safeEqual(req.query.secret ?? '', secret);
  }

  parse(req: RawWebhook): InboundEvent[] {
    const b = (req.body ?? {}) as Record<string, string | undefined>;
    const at = new Date().toISOString();
    if (b.type === 'inbound' || (b.sender && b.message && !b.status)) {
      const id = b.message_id ?? b.id ?? `${b.sender}-${at}`;
      return [{ kind: 'message', account: b.receiver, from: b.sender!, externalId: id, text: b.message ?? '', at }];
    }
    if (b.message_id && b.status) {
      const s = b.status.toLowerCase();
      const status = s.includes('deliver') ? 'DELIVERED' : s.includes('sent') ? 'SENT' : 'FAILED';
      return [{ kind: 'status', externalId: b.message_id, status, error: status === 'FAILED' ? b.status : undefined, at }];
    }
    return [];
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const apiKey = acct.credentials.apiKey;
    if (!apiKey) throw new ChannelSendError('Termii account needs apiKey');
    // The DND route delivers to numbers on the national do-not-disturb list; transactional content only.
    const channel = msg.route === 'TRANSACTIONAL' ? 'dnd' : 'generic';
    const res = await this.http('https://api.ng.termii.com/api/sms/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: apiKey, to: msg.to.replace(/^\+/, ''), from: acct.identifier ?? 'Kasuwa', sms: textOf(msg), type: 'plain', channel }),
    });
    const j = await readJson(res);
    if (!res.ok || !j.message_id) throw new ChannelSendError(`Termii rejected the message: ${(j.message as string | undefined) ?? res.status}`, res.status >= 500);
    return { externalId: String(j.message_id), accepted: true };
  }

  estimateCost(country: string, msg: { segments?: number }) {
    return smsCost(this.provider, country, msg.segments ?? 1);
  }
}

/** Twilio signs `url + sorted(key+value)` with HMAC-SHA1 of the auth token, base64. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return createHmac('sha1', authToken).update(data).digest('base64');
}

export class TwilioDriver implements ChannelDriver {
  readonly provider = 'twilio';
  readonly kind = 'SMS' as const;
  readonly capabilities = SMS_CAPS;
  constructor(private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    const token = acct.credentials.authToken;
    const given = req.headers['x-twilio-signature'];
    if (!token || !given) return false;
    return safeEqual(given, twilioSignature(token, req.url, formBody(req)));
  }

  parse(req: RawWebhook): InboundEvent[] {
    const f = formBody(req);
    const at = new Date().toISOString();
    if (f.MessageStatus && f.MessageSid && !f.Body) {
      const s = f.MessageStatus;
      const status = s === 'delivered' ? 'DELIVERED' : s === 'read' ? 'READ' : s === 'failed' || s === 'undelivered' ? 'FAILED' : 'SENT';
      return [{ kind: 'status', externalId: f.MessageSid, status, error: status === 'FAILED' ? `Twilio error ${f.ErrorCode ?? s}` : undefined, at }];
    }
    if (f.MessageSid && f.From) {
      const n = Number(f.NumMedia ?? 0);
      const media = Array.from({ length: n }, (_, i) => ({ url: f[`MediaUrl${i}`], mimeType: f[`MediaContentType${i}`] }));
      return [{ kind: 'message', account: f.To, from: f.From, fromName: f.ProfileName, externalId: f.MessageSid, text: f.Body ?? '', media: media.length ? media : undefined, at }];
    }
    return [];
  }

  ack() {
    return { contentType: 'text/xml', body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>' };
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const { accountSid, authToken } = acct.credentials;
    if (!accountSid || !authToken) throw new ChannelSendError('Twilio account needs accountSid and authToken');
    const form = new URLSearchParams({ To: msg.to, Body: textOf(msg) });
    const sid = acct.config.messagingServiceSid;
    if (typeof sid === 'string' && sid) form.set('MessagingServiceSid', sid);
    else form.set('From', acct.identifier ?? '');
    const res = await this.http(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString(),
    });
    const j = await readJson(res);
    if (!res.ok || !j.sid) throw new ChannelSendError(`Twilio rejected the message: ${(j.message as string | undefined) ?? res.status}`, res.status >= 500 || res.status === 429);
    return { externalId: String(j.sid), accepted: true };
  }

  estimateCost(country: string, msg: { segments?: number }) {
    return smsCost(this.provider, country, msg.segments ?? 1);
  }
}

/** Writes to the application log instead of a carrier. The default for new tenants and for local development. */
export class LogSmsDriver implements ChannelDriver {
  readonly provider = 'log';
  readonly kind = 'SMS' as const;
  readonly capabilities = SMS_CAPS;
  readonly sent: { to: string; text: string; from: string | null }[] = [];

  verify(): boolean { return true; }
  parse(req: RawWebhook): InboundEvent[] {
    const b = (req.body ?? {}) as { from?: string; text?: string; id?: string };
    return b.from && b.text !== undefined ? [{ kind: 'message', from: b.from, externalId: b.id ?? `log-${Date.now()}`, text: b.text, at: new Date().toISOString() }] : [];
  }
  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    this.sent.push({ to: msg.to, text: textOf(msg), from: acct.identifier });
    return { externalId: `log-${msg.clientRef}`, accepted: true };
  }
  estimateCost(_c: string, msg: { text?: string; segments?: number }) {
    return smsCost('log', 'ZZ', msg.segments ?? (msg.text ? smsSegments(msg.text) : 1));
  }
}
