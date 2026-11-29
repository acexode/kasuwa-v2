import { whatsappCost } from '../costs';
import {
  ChannelSendError, type ChannelCapabilities, type ChannelDriver, type DriverAccount, type FetchFn, type InboundEvent, type InboundMedia, type Interactive,
  type OutboundMessage, type RawWebhook, type RemoteTemplate, type SendResult, type SubmittedTemplate, type TemplateSubmission,
} from '../spi';
import { defaultFetch, isoFromEpoch, readJson, safeEqual, verifyMetaSignature } from './util';

const GRAPH = 'https://graph.facebook.com/v21.0';

const MEDIA_TYPE = (mime: string): 'image' | 'video' | 'audio' | 'document' =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document';

/** Cloud API limits: 3 reply buttons (title 20), list of up to 10 rows (title 24). Throws a ChannelSendError when exceeded. */
export function validateInteractive(i: Interactive): void {
  if (i.body.length === 0 || i.body.length > 1024) throw new ChannelSendError('Interactive body must be 1-1024 characters');
  if (i.type === 'buttons') {
    if (i.buttons.length < 1 || i.buttons.length > 3) throw new ChannelSendError('WhatsApp allows 1-3 reply buttons');
    if (i.buttons.some((b) => b.title.length === 0 || b.title.length > 20)) throw new ChannelSendError('Button titles are limited to 20 characters');
  } else {
    if (i.rows.length < 1 || i.rows.length > 10) throw new ChannelSendError('WhatsApp lists allow 1-10 rows');
    if (i.rows.some((r) => r.title.length === 0 || r.title.length > 24)) throw new ChannelSendError('List row titles are limited to 24 characters');
    if (i.buttonLabel.length === 0 || i.buttonLabel.length > 20) throw new ChannelSendError('List button label is limited to 20 characters');
  }
}

/** Builds the Cloud API `/messages` body. Pure, so it is unit-tested without a network. */
export function buildWhatsAppPayload(msg: OutboundMessage): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: msg.to.replace(/^\+/, '') };
  if (msg.template) {
    const components = msg.template.variables.length ? [{ type: 'body', parameters: msg.template.variables.map((text) => ({ type: 'text', text })) }] : [];
    return { ...base, type: 'template', template: { name: msg.template.name, language: { code: msg.template.language }, components } };
  }
  if (msg.interactive) {
    validateInteractive(msg.interactive);
    const i = msg.interactive;
    return {
      ...base, type: 'interactive',
      interactive: i.type === 'buttons'
        ? { type: 'button', body: { text: i.body }, action: { buttons: i.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) } }
        : { type: 'list', body: { text: i.body }, action: { button: i.buttonLabel, sections: [{ title: 'Options', rows: i.rows.map((r) => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }] } },
    };
  }
  const m = msg.media?.[0];
  if (m) {
    const t = MEDIA_TYPE(m.mimeType);
    return { ...base, type: t, [t]: { link: m.url, ...(m.caption || msg.text ? { caption: m.caption ?? msg.text } : {}), ...(t === 'document' && m.filename ? { filename: m.filename } : {}) } };
  }
  return { ...base, type: 'text', text: { body: msg.text ?? '', preview_url: false } };
}

const VARIABLE = /\{\{(\d+)\}\}/g;

/** Meta's rules for template names and bodies, checked before the call so the admin gets a clear reason. Returns the problem, or null. */
export function templateProblem(t: { name: string; components: unknown }): string | null {
  if (!/^[a-z0-9_]{1,512}$/.test(t.name)) return 'Template names use lowercase letters, numbers and underscores only';
  const body = (Array.isArray(t.components) ? (t.components as { type?: string; text?: string }[]) : []).find((c) => String(c.type).toUpperCase() === 'BODY')?.text;
  if (!body?.trim()) return 'The template needs a body';
  if (/^\s*\{\{\d+\}\}/.test(body) || /\{\{\d+\}\}[\s.!?]*$/.test(body)) return 'WhatsApp does not allow a variable at the very start or end of the body';
  const nums = [...new Set([...body.matchAll(VARIABLE)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (nums.some((n, i) => n !== i + 1)) return 'Number the variables {{1}}, {{2}}, ... in order';
  return null;
}

/** Local components to the Graph API shape: upper-case types, and the example values Meta requires for a body with variables. */
export function toMetaComponents(components: unknown): Record<string, unknown>[] {
  return (Array.isArray(components) ? (components as Record<string, unknown>[]) : []).map((c) => {
    const type = String(c.type).toUpperCase();
    const out: Record<string, unknown> = { ...c, type };
    if (type === 'BODY' && typeof c.text === 'string' && !c.example) {
      const n = new Set([...c.text.matchAll(VARIABLE)].map((m) => m[1])).size;
      if (n) out.example = { body_text: [Array.from({ length: n }, (_, i) => `Example ${i + 1}`)] };
    }
    return out;
  });
}

type WaValue = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: { profile?: { name?: string }; wa_id?: string }[];
  messages?: Record<string, unknown>[];
  statuses?: { id: string; status: string; timestamp?: string; errors?: { code?: number; title?: string; message?: string }[] }[];
  event?: string;
  message_template_name?: string;
  message_template_language?: string;
  message_template_category?: string;
  current_limit?: string;
};

export class WhatsAppCloudDriver implements ChannelDriver {
  readonly provider = 'meta_cloud';
  readonly kind = 'WHATSAPP' as const;
  readonly capabilities: ChannelCapabilities = { templates: true, media: true, interactive: true, readReceipts: true, sessionWindowHours: 24, maxTextLength: 4096 };

  constructor(private readonly http: FetchFn = defaultFetch) {}

  verify(req: RawWebhook, acct: DriverAccount): boolean {
    return verifyMetaSignature(req, acct.credentials.appSecret);
  }

  /** `GET ?hub.mode=subscribe&hub.verify_token=..&hub.challenge=..`: echo the challenge only for our verify token. */
  handshake(req: RawWebhook, acct: DriverAccount): string | null | 'forbidden' {
    if (req.query['hub.mode'] !== 'subscribe') return null;
    const expected = acct.credentials.verifyToken;
    return expected && safeEqual(req.query['hub.verify_token'] ?? '', expected) ? (req.query['hub.challenge'] ?? '') : 'forbidden';
  }

  parse(req: RawWebhook): InboundEvent[] {
    const out: InboundEvent[] = [];
    const body = req.body as { entry?: { changes?: { field?: string; value?: WaValue }[] }[] } | null;
    for (const entry of body?.entry ?? []) {
      for (const ch of entry.changes ?? []) {
        const v = ch.value;
        if (!v) continue;
        const account = v.metadata?.phone_number_id;
        if (ch.field === 'messages') {
          for (const m of v.messages ?? []) {
            const e = this.parseMessage(m, v, account);
            if (e) out.push(e);
          }
          for (const s of v.statuses ?? []) {
            const status = s.status === 'sent' ? 'SENT' : s.status === 'delivered' ? 'DELIVERED' : s.status === 'read' ? 'READ' : s.status === 'failed' ? 'FAILED' : null;
            if (status) out.push({ kind: 'status', account, externalId: s.id, status, error: s.errors?.[0] ? `${s.errors[0].code ?? ''} ${s.errors[0].title ?? s.errors[0].message ?? ''}`.trim() : undefined, at: isoFromEpoch(s.timestamp) });
          }
        } else if (ch.field === 'message_template_status_update' && v.message_template_name) {
          const status = String(v.event ?? '').toUpperCase();
          out.push({
            kind: 'template', name: v.message_template_name, language: v.message_template_language ?? 'en',
            status: (['APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'PENDING'].includes(status) ? status : 'PENDING') as 'APPROVED', category: v.message_template_category,
          });
        } else if (ch.field === 'phone_number_quality_update' && v.event) {
          out.push({ kind: 'quality', rating: String(v.event) });
        }
      }
    }
    return out;
  }

  private parseMessage(m: Record<string, unknown>, v: WaValue, account: string | undefined): InboundEvent | null {
    const from = String(m.from ?? '');
    const id = String(m.id ?? '');
    if (!from || !id) return null;
    const name = v.contacts?.find((c) => c.wa_id === from)?.profile?.name;
    const base = { kind: 'message' as const, account, from: `+${from.replace(/^\+/, '')}`, fromName: name, externalId: id, at: isoFromEpoch(m.timestamp as string) };
    const type = String(m.type ?? 'text');
    if (type === 'text') return { ...base, text: (m.text as { body?: string } | undefined)?.body ?? '' };
    if (type === 'interactive') {
      const i = m.interactive as { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } } | undefined;
      const r = i?.button_reply ?? i?.list_reply;
      return r ? { ...base, text: r.title, reply: { id: r.id, title: r.title } } : null;
    }
    if (type === 'button') {
      const b = m.button as { text?: string; payload?: string } | undefined;
      return { ...base, text: b?.text ?? '', reply: { id: b?.payload ?? b?.text ?? '', title: b?.text ?? '' } };
    }
    if (['image', 'video', 'audio', 'document', 'sticker', 'voice'].includes(type)) {
      const media = m[type] as { id?: string; mime_type?: string; caption?: string; filename?: string } | undefined;
      const item: InboundMedia = { id: media?.id, mimeType: media?.mime_type, caption: media?.caption, filename: media?.filename };
      return { ...base, text: media?.caption, media: [item] };
    }
    if (type === 'location') {
      const l = m.location as { latitude?: number; longitude?: number; name?: string } | undefined;
      return { ...base, text: `Location: ${l?.name ? `${l.name} ` : ''}(${l?.latitude}, ${l?.longitude})` };
    }
    return { ...base, text: `[unsupported ${type} message]` };
  }

  async send(acct: DriverAccount, msg: OutboundMessage): Promise<SendResult> {
    const token = acct.credentials.accessToken;
    if (!token || !acct.identifier) throw new ChannelSendError('WhatsApp account is missing its access token or phone number id');
    const res = await this.http(`${GRAPH}/${acct.identifier}/messages`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(buildWhatsAppPayload(msg)),
    });
    const j = await readJson(res);
    if (!res.ok) {
      const err = j.error as { message?: string; code?: number } | undefined;
      throw new ChannelSendError(`WhatsApp rejected the message: ${err?.message ?? res.status}`, res.status >= 500 || res.status === 429);
    }
    const id = (j.messages as { id?: string }[] | undefined)?.[0]?.id;
    if (!id) throw new ChannelSendError('WhatsApp returned no message id');
    return { externalId: id, accepted: true };
  }

  estimateCost(country: string, msg: { template?: { name: string }; category?: string }): { currency: string; micros: number } {
    const cat = (msg.category ?? (msg.template ? 'UTILITY' : 'SERVICE')) as 'MARKETING';
    return whatsappCost(country, cat);
  }

  async syncTemplates(acct: DriverAccount): Promise<RemoteTemplate[]> {
    const waba = acct.credentials.wabaId;
    if (!waba || !acct.credentials.accessToken) throw new ChannelSendError('WhatsApp account needs wabaId and accessToken to sync templates');
    const out: RemoteTemplate[] = [];
    let url: string | null = `${GRAPH}/${waba}/message_templates?fields=name,language,category,status,components,id&limit=100`;
    for (let i = 0; url && i < 20; i++) {
      const res: Awaited<ReturnType<FetchFn>> = await this.http(url, { headers: { authorization: `Bearer ${acct.credentials.accessToken}` } });
      const j = await readJson(res);
      if (!res.ok) throw new ChannelSendError(`Template sync failed (${res.status})`, res.status >= 500);
      for (const t of (j.data as { id?: string; name: string; language: string; category: string; status: string; components: unknown }[] | undefined) ?? []) {
        out.push({ name: t.name, language: t.language, category: t.category, status: t.status, components: t.components, externalId: t.id });
      }
      url = ((j.paging as { next?: string } | undefined)?.next) ?? null;
    }
    return out;
  }

  /** `POST /{waba-id}/message_templates`. Meta answers with the template id and its starting status (usually PENDING). */
  async submitTemplate(acct: DriverAccount, t: TemplateSubmission): Promise<SubmittedTemplate> {
    const waba = acct.credentials.wabaId;
    if (!waba || !acct.credentials.accessToken) throw new ChannelSendError('WhatsApp account needs wabaId and accessToken to submit templates');
    const problem = templateProblem(t);
    if (problem) throw new ChannelSendError(problem);
    const res = await this.http(`${GRAPH}/${waba}/message_templates`, {
      method: 'POST', headers: { authorization: `Bearer ${acct.credentials.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: t.name, language: t.language, category: t.category, components: toMetaComponents(t.components) }),
    });
    const j = await readJson(res);
    if (!res.ok) {
      const err = j.error as { message?: string; error_user_title?: string; error_user_msg?: string; code?: number } | undefined;
      // Meta's own wording: the admin can act on it (for example a missing whatsapp_business_management permission).
      throw new ChannelSendError(`Meta refused the template: ${[err?.error_user_title, err?.error_user_msg ?? err?.message ?? res.status].filter(Boolean).join(' - ')}`, res.status >= 500 || res.status === 429);
    }
    const id = j.id as string | undefined;
    if (!id) throw new ChannelSendError('Meta returned no template id');
    return { externalId: String(id), status: String(j.status ?? 'PENDING').toUpperCase(), category: typeof j.category === 'string' ? j.category : undefined };
  }

  async downloadMedia(acct: DriverAccount, m: InboundMedia): Promise<{ data: Buffer; mimeType: string }> {
    const auth = { authorization: `Bearer ${acct.credentials.accessToken}` };
    if (!m.id) throw new ChannelSendError('Media has no id');
    const meta = await readJson(await this.http(`${GRAPH}/${m.id}`, { headers: auth }));
    const url = meta.url as string | undefined;
    if (!url) throw new ChannelSendError('Media url unavailable');
    const res = await this.http(url, { headers: auth });
    if (!res.ok) throw new ChannelSendError(`Media download failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { data: buf, mimeType: (meta.mime_type as string | undefined) ?? m.mimeType ?? 'application/octet-stream' };
  }
}
