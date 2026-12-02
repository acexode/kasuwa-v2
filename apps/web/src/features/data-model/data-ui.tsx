'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  AccountsIcon, CallIcon, ContactsIcon, ConversationsIcon, CubeIcon, InvoicesIcon, FileTextIcon, LeadsIcon, OpportunitiesIcon,
  PaymentsIcon, RecordPaymentIcon, SmsIcon, cn, type IconComponent,
} from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import type { AdminObject } from './admin-model';

/** Record count per object id from the API; null means the object has no countable table. */
export const useObjectStats = () =>
  useQuery({
    queryKey: qk(getTenant(), 'metadata', 'object-stats'),
    queryFn: async () => (await api.get<{ data: Record<string, number | null> }>('/metadata/objects-stats')).data,
    staleTime: 30_000,
  });

export type Area = 'sales' | 'service' | 'money' | 'custom' | 'marketing' | 'compliance' | 'community' | 'system';
/** Areas shown open by default, then the ones collapsed to a one-line summary (the design's grouping). */
export const OPEN_AREAS: Area[] = ['sales', 'service', 'money', 'custom'];
export const FOLDED_AREAS: Area[] = ['marketing', 'compliance', 'community', 'system'];

const AREA_OF: Record<string, Area> = {};
const put = (area: Area, names: string) => names.split(' ').forEach((n) => { AREA_OF[n] = area; });
put('sales', 'lead person company opportunity quote product');
put('service', 'ticket conversation call ticketQueue knowledgeArticle surveyResponse checkIn');
put('money', 'invoice payment subscription salesOrder purchaseOrder paymentLink priceBook taxRule discountSchedule');
put('marketing', 'segment journey sequence marketingForm marketingEvent eventRegistration landingPage');
put('compliance', 'consentRecord dndEntry dsarRequest legalHold retentionPolicy');
put('community', 'communityTopic communityReply communityCategory badge contest');

/** Objects have no area in the metadata, so the grouping is a fixed map of the standard objects; every custom object sits in its own group. */
export const areaOf = (o: Pick<AdminObject, 'apiName' | 'isCustom'>): Area => (o.isCustom ? 'custom' : AREA_OF[o.apiName] ?? 'system');

const ICONS: Record<string, IconComponent> = {
  lead: LeadsIcon, person: ContactsIcon, company: AccountsIcon, opportunity: OpportunitiesIcon, quote: FileTextIcon,
  ticket: SmsIcon, conversation: ConversationsIcon, call: CallIcon, invoice: InvoicesIcon, payment: PaymentsIcon,
};

/** The drawn icon for the objects the design shows; the cube (or a payment card for money objects) for the rest. */
export function ObjectIcon({ object, size = 16, className }: { object: Pick<AdminObject, 'apiName' | 'isCustom'>; size?: number; className?: string }) {
  const Icon = ICONS[object.apiName] ?? (areaOf(object) === 'money' ? RecordPaymentIcon : CubeIcon);
  return <Icon size={size} className={className} />;
}

/** 32px rounded tile behind an object icon; custom objects take the jade tint. */
export function ObjectTile({ object, size = 32 }: { object: Pick<AdminObject, 'apiName' | 'isCustom'>; size?: 32 | 40 }) {
  return (
    <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-[8px]', size === 40 ? 'size-10' : 'size-8', object.isCustom ? 'bg-jade-tint text-jade-text' : 'bg-surface-sunken text-slate-strong')}>
      <ObjectIcon object={object} />
    </span>
  );
}

export const fmt = (n: number, locale?: string) => userNumberFormat(locale).format(n);

/** Eyebrow line used above groups of fields in the settings cards. */
export function GroupLabel({ children }: { children: ReactNode }) {
  return <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{children}</span>;
}

/** An object's counts the way the list shows them. */
export function objectCounts(o: AdminObject) {
  const active = o.fields.filter((f) => f.isActive);
  return { fields: active.length, custom: active.filter((f) => f.isCustom).length };
}
