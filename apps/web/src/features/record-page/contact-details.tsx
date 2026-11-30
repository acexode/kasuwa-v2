'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { LockIcon, PageLayoutIcon, Tooltip } from '@kasuwa/ui';
import { emailsToList } from '@/features/fields/codec';
import { detailFields } from '@/features/fields/targets';
import type { FieldMetadata, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { languageName } from './contact-chips';
import { useContactProfile, type ContactProfile } from './contact360-api';
import { FactRow, Section, SystemRows, labelCls, rowCls } from './facts';
import { useMultiProgramme } from './record-fields';

/** Pure: "+234 806 555 0190" from a stored phones value. Nigerian numbers (also 0806…) are grouped; other numbers keep what was typed. */
export function formatMobile(phones: unknown): string | null {
  const p = (phones && typeof phones === 'object' ? phones : {}) as { primaryPhoneNumber?: unknown; primaryPhoneCallingCode?: unknown; primaryPhoneCountryCode?: unknown };
  const raw = typeof p.primaryPhoneNumber === 'string' ? p.primaryPhoneNumber.trim() : '';
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  const calling = typeof p.primaryPhoneCallingCode === 'string' ? p.primaryPhoneCallingCode.replace(/[^\d]/g, '') : '';
  const national = raw.startsWith('+234') ? digits.slice(3) : digits.startsWith('234') && digits.length === 13 ? digits.slice(3) : (calling === '234' || p.primaryPhoneCountryCode === 'NG') && !raw.startsWith('+') ? digits.replace(/^0/, '') : null;
  if (national && national.length === 10) return `+234 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  return raw;
}

const channelKey = (c: string) => c.toLowerCase();

function Row({ label, children, lock }: { label: string; children: ReactNode; lock?: string }) {
  return (
    <div className={rowCls}>
      <dt className={labelCls}>{label}</dt>
      <dd className="m-0 flex min-h-[17px] min-w-0 items-center justify-between gap-2 break-words text-[14px] leading-[normal] text-ink">
        <span className="min-w-0">{children}</span>
        {lock && <Tooltip content={lock}><span className="inline-flex text-slate" aria-label={lock} role="img"><LockIcon size={12} strokeWidth={2} aria-hidden /></span></Tooltip>}
      </dd>
    </div>
  );
}

function ContactRows({ record, profile }: { record: RecordRow; profile: ContactProfile | undefined }) {
  const t = useTranslations('contact360.details');
  const locale = useLocale();
  const fmt = useFormat();
  const mobile = formatMobile(record.phones);
  const email = emailsToList(record.emails)[0];
  const ch = profile?.preferredChannel;
  const channel = ch ? (t.has(`channels.${channelKey(ch.channel)}`) ? t(`channels.${channelKey(ch.channel)}`) : ch.channel) : null;
  const hour = ch?.hour != null ? `${String(ch.hour).padStart(2, '0')}:00` : null;
  const lang = profile?.language ? languageName(profile.language, locale) : null;
  const rows = [
    mobile && <Row key="m" label={t('mobile')}><span className="tabular-nums">{mobile}{profile?.carrier && <> · <span className="text-slate">{profile.carrier}</span></>}</span></Row>,
    email && <Row key="e" label={t('workEmail')}>{email}</Row>,
    channel && <Row key="c" label={t('preferredChannel')}>{hour ? t('channelUsually', { channel, time: hour, zone: fmt.timeZone === 'Africa/Lagos' ? 'WAT' : fmt.timeZone }) : channel}</Row>,
    lang && <Row key="l" label={t('language')}>{lang}{profile?.languageSource === 'conversation' && <span className="text-slate"> · {t('fromConversations')}</span>}</Row>,
  ].filter(Boolean);
  return <>{rows.length ? rows : <p className="m-0 text-[13px] text-slate">{t('noContact')}</p>}</>;
}

function AddressRows({ record, field, readOnly }: { record: RecordRow; field: FieldMetadata | undefined; readOnly?: boolean }) {
  const t = useTranslations('contact360.details');
  const a = (record.address && typeof record.address === 'object' ? record.address : null) as Record<string, string | null> | null;
  const [editing, setEditing] = useState(false);
  if (!field) return null;
  const empty = !a || !Object.values(a).some((v) => typeof v === 'string' && v.trim());
  const place = [a?.city, a?.lga].filter((x) => typeof x === 'string' && x).join(' · ');
  return (
    <Section
      title={t('addresses')}
      action={!readOnly && <button type="button" onClick={() => setEditing((e) => !e)} className="text-[13px] font-semibold normal-case tracking-normal text-jade-link hover:underline">{empty ? t('add') : editing ? t('done') : t('edit')}</button>}
    >
      {editing ? <FactRow object="person" recordId={String(record.id)} field={field} value={record.address} readOnly={readOnly} />
        : empty ? <p className="m-0 text-[13px] text-slate">{t('noAddress')}</p>
        : (
          <div className="flex flex-col gap-1 text-[14px]" data-testid="address-row">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{t('addressLabel')}</span>
              <span className="inline-flex h-6 flex-none items-center rounded-tag bg-seg-track px-2 text-[12px] font-medium text-slate-strong">{t('primary')}</span>
            </div>
            {a?.street1 && <span>{a.street1}</span>}
            {a?.street2 && <span>{a.street2}</span>}
            {place && <span className="text-slate-strong">{place}</span>}
            {a?.landmark && <span><strong className="font-semibold">{t('landmark')}</strong> {a.landmark}</span>}
          </div>
        )}
    </Section>
  );
}

export type ContactDetailsProps = {
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  layoutName: string | null;
  readOnly?: boolean;
};

/**
 * The Details column of the contact page: Contact (mobile with its network, work email, preferred channel, language), Addresses
 * (landmark and Primary chip), Commercial (calculated, so locked), then the rest of the editable fields and System. Sections with
 * nothing in them stay out. There is no identity section: Kasuwa is not a financial app.
 */
export function ContactDetails({ objectMeta, recordId, record, layoutName, readOnly }: ContactDetailsProps) {
  const t = useTranslations('contact360.details');
  const tf = useTranslations('recordPage.ws');
  const fmt = useFormat();
  const multi = useMultiProgramme();
  const profile = useContactProfile(recordId);
  const fields = detailFields(objectMeta.fields, { multiProgramme: multi, labelField: objectMeta.labelIdentifierField });
  const addressField = objectMeta.fields.find((f) => f.apiName === 'address');
  const rest = fields.filter((f) => !['address'].includes(f.apiName));
  const p = profile.data;
  const ltv = p?.lifetimeValue.map((v) => fmt.money({ amountMinor: v.amountMinor, currencyCode: v.currency })).join(' · ');
  const commercial = [
    ltv && <Row key="ltv" label={t('lifetimeValue')} lock={t('calculated')}><span className="tabular-nums">{ltv}</span></Row>,
    p?.paymentTermsDays != null && <Row key="terms" label={t('paymentTerms')} lock={t('fromInvoices')}>{t('days', { count: p.paymentTermsDays })}</Row>,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-2" data-testid="contact-details">
      <div className="flex items-center justify-between">
        <span className="text-[16px] font-semibold">{tf('details')}</span>
        {<span className="inline-flex h-6 flex-none items-center gap-1 whitespace-nowrap rounded-tag bg-divider px-2 text-[12px] font-medium text-slate-strong" data-testid="layout-chip"><PageLayoutIcon size={12} strokeWidth={2} aria-hidden />{t('layout', { name: layoutName ?? t('defaultLayout') })}</span>}
      </div>
      <div className="flex min-w-0 flex-col">
        <Section title={t('contact')}><ContactRows record={record} profile={p} /></Section>
        <AddressRows record={{ ...record, id: recordId }} field={addressField} readOnly={readOnly} />
        {commercial.length > 0 && <Section title={t('commercial')}>{commercial}</Section>}
        <Section title={t('about')} defaultOpen={false}>
          {rest.map((f) => <FactRow key={f.id} object="person" recordId={recordId} field={f} value={record[f.apiName]} readOnly={readOnly} />)}
        </Section>
        <SystemRows record={record} defaultOpen={false} />
      </div>
    </div>
  );
}

