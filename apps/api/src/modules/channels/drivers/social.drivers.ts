import {
  ChannelSendError, type ChannelCapabilities, type ChannelDriver, type ChannelKind, type DriverAccount, type FetchFn, type InboundEvent, type OutboundMessage, type RawWebhook, type SendResult,
} from '../spi';
import { defaultFetch, isoFromEpoch, readJson, safeEqual, verifyMetaSignature } from './util';

const GRAPH = 'https://graph.facebook.com/v21.0';
const FREE = { micros: 0, currency: 'USD' };

type MessagingEntry = { id?: string; messaging?: { sender?: { id: string }; recipient?: { id: string }; timestamp?: number; message?: { mid: string; text?: string; is_echo?: boolean; attachments?: { type: string; payload?: { url?: string } }[]; quick_reply?: { payload: string } }; postback?: { mid?: string; title?: string; payload?: string }; delivery?: { mids?: string[] }; read?: { watermark?: number } }[] };

/** Messenger and Instagram DMs share the Graph "Send API" and Meta's signature. The messaging window is 24 h (7 days with a human-agent tag). */
class MetaSocialDriver implements ChannelDriver {
  readonly capabilities: ChannelCapabilities = { templates: false, media: true, interactive: true, readReceipts: true, sessionWindowHours: 24, maxTextLength: 2000 };
  constructor(readonly kind: ChannelKind, readonly provider: string, private readonly object: string, private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    return verifyMetaSignature(req, acct.credentials.appSecret);
  }

  handshake(req: RawWebhook, acct: DriverAccount): string | null | 'forbidden' {
    if (req.query['hub.mode'] !== 'subscribe') return null;
    const expected = acct.credentials.verifyToken;
    return expected && safeEqual(req.query['hub.verify_token'] ?? '', expected) ? (req.query['hub.challenge'] ?? '') : 'forbidden';
  }

  parse(req: RawWebhook): InboundEvent[] {
    const body = req.body as { object?: string; entry?: MessagingEntry[] } | null;
    if (!body || body.object !== this.object) return [];
    const out: InboundEvent[] = [];
    for (const entry of body.entry ?? []) {
      for (const m of entry.messaging ?? []) {
        const at = m.timestamp ? new Date(m.timestamp).toISOString() : new Date().toISOString();
        if (m.message && !m.message.is_echo && m.sender) {
          const media = m.message.attachments?.map((a) => ({ url: a.payload?.url, mimeType: a.type === 'image' ? 'image/*' : undefined }));
          out.push({ kind: 'message', account: entry.id, from: m.sender.id, externalId: m.message.mid, text: m.message.text, media: media?.length ? media : undefined, reply: m.message.quick_reply ? { id: m.message.quick_reply.payload, title: m.message.text ?? '' } : undefined, at });
        } else if (m.postback && m.sender) {
          out.push({ kind: 'message', account: entry.id, from: m.sender.id, externalId: m.postback.mid ?? `pb-${m.sender.id}-${at}`, text: m.postback.title, reply: { id: m.postback.payload ?? '', title: m.postback.title ?? '' }, at });
        } else if (m.delivery?.mids) {
          for (const mid of m.delivery.mids) out.push({ kind: 'status', account: entry.id, externalId: mid, status: 'DELIVERED', at });
        }
      }
    }
    return out;
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const token = acct.credentials.accessToken;
    if (!token) throw new ChannelSendError(`${this.kind} account needs an access token`);
    const message: Record<string, unknown> = msg.media?.[0]
      ? { attachment: { type: msg.media[0].mimeType.startsWith('image/') ? 'image' : 'file', payload: { url: msg.media[0].url, is_reusable: false } } }
      : msg.interactive?.type === 'buttons'
        ? { text: msg.interactive.body, quick_replies: msg.interactive.buttons.map((b) => ({ content_type: 'text', title: b.title, payload: b.id })) }
        : { text: msg.text ?? msg.interactive?.body ?? '' };
    const res = await this.http(`${GRAPH}/me/messages`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ recipient: { id: msg.to }, messaging_type: 'RESPONSE', message }),
    });
    const j = await readJson(res);
    if (!res.ok || !j.message_id) throw new ChannelSendError(`${this.kind} rejected the message: ${(j.error as { message?: string } | undefined)?.message ?? res.status}`, res.status >= 500);
    return { externalId: String(j.message_id), accepted: true };
  }

  estimateCost() {
    return FREE;
  }
}

export const messengerDriver = (http?: FetchFn): ChannelDriver => new MetaSocialDriver('MESSENGER', 'meta_messenger', 'page', http);
export const instagramDriver = (http?: FetchFn): ChannelDriver => new MetaSocialDriver('INSTAGRAM', 'meta_instagram', 'instagram', http);

type TgUpdate = { update_id: number; message?: { message_id: number; chat: { id: number }; from?: { first_name?: string; last_name?: string; username?: string }; text?: string; caption?: string; date: number; photo?: unknown[]; document?: { file_name?: string; mime_type?: string } }; callback_query?: { id: string; from: { id: number; first_name?: string }; data?: string; message?: { chat: { id: number } } } };

/** Telegram Bot API. The webhook is registered with a `secret_token`, echoed back in `X-Telegram-Bot-Api-Secret-Token`. */
export class TelegramDriver implements ChannelDriver {
  readonly provider = 'telegram_bot';
  readonly kind = 'TELEGRAM' as const;
  readonly capabilities: ChannelCapabilities = { templates: false, media: true, interactive: true, readReceipts: false, sessionWindowHours: null, maxTextLength: 4096 };
  constructor(private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    const secret = acct.credentials.secretToken;
    return !!secret && safeEqual(req.headers['x-telegram-bot-api-secret-token'] ?? '', secret);
  }

  parse(req: RawWebhook): InboundEvent[] {
    const u = req.body as TgUpdate | null;
    if (!u) return [];
    if (u.message) {
      const m = u.message;
      const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || m.from?.username;
      return [{ kind: 'message', from: String(m.chat.id), fromName: name, externalId: `${m.chat.id}:${m.message_id}`, text: m.text ?? m.caption, media: m.document ? [{ filename: m.document.file_name, mimeType: m.document.mime_type }] : m.photo ? [{ mimeType: 'image/jpeg' }] : undefined, at: isoFromEpoch(m.date) }];
    }
    if (u.callback_query?.message) {
      const c = u.callback_query;
      return [{ kind: 'message', from: String(c.message!.chat.id), fromName: c.from.first_name, externalId: `cb:${c.id}`, text: c.data, reply: { id: c.data ?? '', title: c.data ?? '' }, at: new Date().toISOString() }];
    }
    return [];
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const token = acct.credentials.botToken;
    if (!token) throw new ChannelSendError('Telegram account needs a bot token');
    const markup = msg.interactive?.type === 'buttons' ? { inline_keyboard: [msg.interactive.buttons.map((b) => ({ text: b.title, callback_data: b.id }))] } : undefined;
    const res = await this.http(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: msg.to, text: msg.text ?? msg.interactive?.body ?? '', ...(markup ? { reply_markup: markup } : {}) }),
    });
    const j = await readJson(res);
    const id = (j.result as { message_id?: number; chat?: { id: number } } | undefined);
    if (!res.ok || !j.ok || !id?.message_id) throw new ChannelSendError(`Telegram rejected the message: ${(j.description as string | undefined) ?? res.status}`, res.status >= 500 || res.status === 429);
    return { externalId: `${msg.to}:${id.message_id}`, accepted: true };
  }

  estimateCost() {
    return FREE;
  }
}
