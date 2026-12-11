import { Injectable, Inject } from '@nestjs/common';
import { Body, Button, Container, Head, Heading, Html, Hr, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { IntlMessageFormat } from 'intl-messageformat';
import { createElement as h, type ReactElement, type ReactNode } from 'react';
import { MAILER, type MailAttachment, type Mailer, type MailerResult } from '../mailer/mailer';
import { CATALOG, type Locale } from './messages';

export type TransactionalProps = {
  invite: { inviter: string; workspace: string; url: string; days: number };
  passwordReset: { email: string; url: string; minutes: number; workspace?: string };
  twoFactor: { code: string; minutes: number };
  digest: { workspace: string; url: string; items: { title: string; body?: string; url?: string }[] };
  workspaceDeletion: { stage: 'deleted' | 'reminder' | 'purged'; workspace: string; date: string; url: string };
  reportDelivery: { report: string; workspace: string; url: string; date: Date; attachments?: MailAttachment[] };
};
export type TransactionalKind = keyof TransactionalProps;

export type Rendered = { subject: string; html: string; text: string };

const BRAND = { bg: '#f4f5f7', card: '#ffffff', text: '#1f2933', muted: '#6b7280', accent: '#0b6b4d' };

export function pickLocale(locale: string | undefined): Locale {
  const l = (locale ?? 'en').toLowerCase().split('-')[0];
  return l === 'fr' || l === 'pt' ? l : 'en';
}

/** Formats an ICU message in `locale`, falling back to English for missing keys. */
export function t(locale: Locale, key: string, values: Record<string, unknown> = {}): string {
  const msg = CATALOG[locale][key] ?? CATALOG.en[key];
  if (!msg) throw new Error(`Missing email message "${key}"`);
  return String(new IntlMessageFormat(msg, locale).format(values as never));
}

const layout = (preview: string, heading: string, children: ReactNode[], footer: string): ReactElement =>
  h(Html, { lang: 'en' },
    h(Head),
    h(Preview, null, preview),
    h(Body, { style: { backgroundColor: BRAND.bg, fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif', margin: 0, padding: '24px 0' } },
      h(Container, { style: { backgroundColor: BRAND.card, borderRadius: 8, padding: 32, maxWidth: 560 } },
        h(Heading, { as: 'h1', style: { color: BRAND.text, fontSize: 22, margin: '0 0 16px' } }, heading),
        ...children,
        h(Hr, { style: { borderColor: '#e5e7eb', margin: '24px 0 12px' } }),
        h(Text, { style: { color: BRAND.muted, fontSize: 12, margin: 0 } }, footer))));

const para = (s: string) => h(Text, { style: { color: BRAND.text, fontSize: 15, lineHeight: '22px' } }, s);
const cta = (label: string, href: string) => h(Section, { style: { margin: '20px 0' } }, h(Button, { href, style: { backgroundColor: BRAND.accent, color: '#fff', padding: '12px 20px', borderRadius: 6, fontSize: 15, textDecoration: 'none' } }, label));

const plain = (parts: string[]) => parts.filter(Boolean).join('\n\n');

export async function renderTransactional<K extends TransactionalKind>(kind: K, localeIn: string | undefined, props: TransactionalProps[K]): Promise<Rendered> {
  const locale = pickLocale(localeIn);
  const p = props as never as Record<string, never>;
  let subject: string;
  let tree: ReactElement;
  let lines: string[];
  switch (kind) {
    case 'invite': {
      const v = props as TransactionalProps['invite'];
      subject = t(locale, 'invite.subject', v);
      const body = t(locale, 'invite.body', v);
      tree = layout(subject, t(locale, 'invite.heading', v), [para(body), cta(t(locale, 'invite.cta'), v.url)], t(locale, 'footer', v));
      lines = [body, `${t(locale, 'invite.cta')}: ${v.url}`];
      break;
    }
    case 'workspaceDeletion': {
      const v = props as TransactionalProps['workspaceDeletion'];
      const k = `wsdel.${v.stage}`;
      subject = t(locale, `${k}.subject`, v);
      const body = t(locale, `${k}.body`, v);
      tree = layout(subject, t(locale, `${k}.heading`), [para(body), cta(t(locale, `${k}.cta`), v.url)], t(locale, 'footer', v));
      lines = [body, `${t(locale, `${k}.cta`)}: ${v.url}`];
      break;
    }
    case 'passwordReset': {
      const v = props as TransactionalProps['passwordReset'];
      subject = t(locale, 'reset.subject');
      const body = t(locale, 'reset.body', v);
      tree = layout(subject, t(locale, 'reset.heading'), [para(body), cta(t(locale, 'reset.cta'), v.url)], t(locale, 'footer', { workspace: v.workspace ?? 'Kasuwa' }));
      lines = [body, `${t(locale, 'reset.cta')}: ${v.url}`];
      break;
    }
    case 'twoFactor': {
      const v = props as TransactionalProps['twoFactor'];
      subject = t(locale, 'twofa.subject');
      const body = t(locale, 'twofa.body', v);
      tree = layout(subject, t(locale, 'twofa.heading'), [para(body), h(Text, { style: { fontSize: 32, letterSpacing: 8, fontWeight: 700, color: BRAND.text, margin: '12px 0' } }, v.code)], t(locale, 'footer', { workspace: 'Kasuwa' }));
      lines = [body, v.code];
      break;
    }
    case 'digest': {
      const v = props as TransactionalProps['digest'];
      subject = t(locale, 'digest.subject', { count: v.items.length, workspace: v.workspace });
      const items = v.items.length
        ? v.items.map((i) => h(Section, { key: i.title, style: { margin: '0 0 12px' } }, h(Text, { style: { margin: 0, fontWeight: 600, color: BRAND.text } }, i.title), ...(i.body ? [h(Text, { style: { margin: 0, color: BRAND.muted, fontSize: 14 } }, i.body)] : [])))
        : [para(t(locale, 'digest.empty'))];
      tree = layout(subject, t(locale, 'digest.heading'), [...items, cta(t(locale, 'digest.cta'), v.url)], t(locale, 'footer', v));
      lines = v.items.length ? v.items.map((i) => `- ${i.title}${i.body ? `: ${i.body}` : ''}`) : [t(locale, 'digest.empty')];
      lines.push(`${t(locale, 'digest.cta')}: ${v.url}`);
      break;
    }
    case 'reportDelivery': {
      const v = props as TransactionalProps['reportDelivery'];
      const values = { report: v.report, date: v.date, attachments: v.attachments?.length ?? 0 };
      subject = t(locale, 'report.subject', values);
      const body = t(locale, 'report.body', values);
      tree = layout(subject, t(locale, 'report.heading', values), [para(body), cta(t(locale, 'report.cta'), v.url)], t(locale, 'footer', v));
      lines = [body, `${t(locale, 'report.cta')}: ${v.url}`];
      break;
    }
    default:
      throw new Error(`Unknown transactional email "${String(kind)}"`);
  }
  void p;
  return { subject, html: await render(tree), text: plain(lines) };
}

/** Sends the built-in system emails through the platform Mailer. */
@Injectable()
export class TransactionalMail {
  constructor(@Inject(MAILER) private readonly mailer: Mailer) {}

  async send<K extends TransactionalKind>(kind: K, to: string, locale: string | undefined, props: TransactionalProps[K]): Promise<MailerResult> {
    const r = await renderTransactional(kind, locale, props);
    const attachments = kind === 'reportDelivery' ? (props as TransactionalProps['reportDelivery']).attachments : undefined;
    return this.mailer.send({ to, subject: r.subject, html: r.html, text: r.text, attachments });
  }
}
