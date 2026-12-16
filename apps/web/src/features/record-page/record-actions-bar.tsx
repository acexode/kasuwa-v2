'use client';

import { usePlaceCall } from '@/lib/use-place-call';
import { CircleCheck, FilePenLine, LayoutPanelLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { KbdChip, IconButton, type MenuItem, AddTaskIcon, CallIcon, PaymentsIcon, ConversationsIcon, EmailIcon, LogActivityIcon, OpportunitiesIcon, SmsIcon, SparklesIcon } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { useLabFlag } from '@/features/settings/lab/use-lab-flag';
import { emailsToList, phonesToList } from '@/features/fields/codec';
import { post, useAct } from '@/features/telephony/hooks';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useShortcut } from '@/shell/shortcuts';
import { useMinWidth } from '@/shell/use-min-width';
import { openSidePanel } from '@/shell/registry/side-panels';
import { focusComposer } from './composer';
import { RecordHeaderActions } from './record-header-actions';
import { rpBtn, rpBtnPrimary } from './rp-ui';
import { PurchaseOrderStatusActions } from './purchase-order-status';
import { SendPaymentLinkButton, SendPaymentLinkDialog } from './send-payment-link';

const iconBtn = '!size-9 !rounded-[10px]';

/** Pure: what the primary header action does for an object, if anything sensible exists. */
export function primaryActionFor(object: string): { key: 'whatsapp' | 'reply' | 'opportunity'; shortcut: string } | null {
  if (object === 'person') return { key: 'whatsapp', shortcut: 'M' };
  if (object === 'ticket') return { key: 'reply', shortcut: 'R' };
  if (object === 'company') return { key: 'opportunity', shortcut: 'C' };
  return null;
}

export type RecordActionsBarProps = {
  object: string;
  id: string;
  label: string;
  record: RecordRow;
  fields: FieldMetadata[];
  deleted?: boolean;
  onCustomise?: () => void;
  /** Side panel: always the icon cluster. */
  compact?: boolean;
};

/** Header action cluster: one primary action, then Ask AI, Call, Email, Log, Task and the More menu. Deleted records keep only Ask AI. */
export function RecordActionsBar({ object, id, label, record, fields, deleted, onCustomise, compact }: RecordActionsBarProps) {
  const t = useTranslations('recordPage.ws');
  const tl = useTranslations('recordPage.layout');
  const ta = useTranslations('ai');
  const tp = useTranslations('contact360.payLink');
  const { has } = useAccess();
  const canLink = has('PAYMENT_LINK_CREATE');
  const [linking, setLinking] = useState(false);
  const phoneField = fields.find((f) => f.type === 'PHONES');
  const emailField = fields.find((f) => f.type === 'EMAILS');
  const phone = phoneField ? phonesToList(record[phoneField.apiName])[0] : undefined;
  const email = emailField ? emailsToList(record[emailField.apiName])[0] : undefined;
  const call = useAct(() => post('/telephony/calls/click-to-call', { to: phone, ...(object === 'person' ? { personId: id } : object === 'company' ? { companyId: id } : {}) }), { success: t('callPlaced') });
  const place = usePlaceCall();
  const dial = () => (phone ? place(phone, () => call.mutate(undefined)) : undefined);
  const primary = primaryActionFor(object);
  const enabled = !deleted;
  const runPrimary = () => {
    if (!primary) return;
    if (primary.key === 'whatsapp') focusComposer('whatsapp');
    else if (primary.key === 'reply') focusComposer('whatsapp');
    else openSidePanel('record.create', { object: 'opportunity' });
  };
  useShortcut('m', () => focusComposer('whatsapp'), { description: t('actions.whatsapp'), scope: 'global', enabled: enabled && object === 'person' });
  useShortcut('l', () => focusComposer('note'), { description: t('actions.log'), scope: 'global', enabled });
  useShortcut('t', () => focusComposer('task'), { description: t('actions.addTask'), scope: 'global', enabled });

  const summariesOn = useLabFlag('ai-record-summaries');
  const extra: MenuItem[] = [
    ...(summariesOn ? [{ label: ta('summarise'), icon: <SparklesIcon size={14} aria-hidden />, onSelect: () => openSidePanel('ai.summary', { object, id }) } satisfies MenuItem] : []),
    ...(onCustomise && !deleted ? [{ label: tl('customise'), icon: <LayoutPanelLeft size={14} aria-hidden />, onSelect: onCustomise } satisfies MenuItem] : []),
  ];
  const btn = (title: string, icon: ReactNode, onClick: () => void, key?: string) => (
    <IconButton key={key ?? title} label={title} title={title} variant="secondary" className={iconBtn} icon={icon} onClick={onClick} />
  );
  const desktop = useMinWidth(768);
  const lbtn = (title: string, icon: ReactNode, onClick: () => void, key: string) => (
    <button key={key} type="button" onClick={onClick} className={rpBtn}>{icon}{title}</button>
  );
  return (
    desktop && !compact ? (
    // Desktop: the designed row of labelled actions. Phones keep the icon cluster below.
    <div className="flex flex-wrap items-center gap-2" data-testid="record-actions-row">
      {enabled && primary && (
        <button type="button" onClick={runPrimary} className={rpBtnPrimary}>
          {primary.key === 'whatsapp' ? <ConversationsIcon size={16} strokeWidth={2} /> : null}
          {primary.key === 'whatsapp' ? t('actions.whatsapp') : t(`primary.${primary.key}`)}
          <KbdChip tone="onPrimary">{primary.shortcut}</KbdChip>
        </button>
      )}
      {enabled && phone && lbtn(t('actions.call'), <CallIcon size={16} strokeWidth={2} />, dial, 'call')}
      {enabled && object === 'person' && lbtn(t('actions.sms'), <SmsIcon size={16} strokeWidth={2} />, () => focusComposer('sms'), 'sms')}
      {enabled && email && lbtn(t('actions.email'), <EmailIcon size={16} strokeWidth={2} />, () => openSidePanel('email.composer', { links: [{ object, recordId: id }], to: [email] }), 'email')}
      {enabled && lbtn(t('actions.log'), <LogActivityIcon size={16} strokeWidth={2} />, () => focusComposer('note'), 'log')}
      {enabled && object === 'person' && lbtn(t('actions.newDeal'), <OpportunitiesIcon size={16} strokeWidth={2} />, () => openSidePanel('record.create', { object: 'opportunity' }), 'deal')}
      {enabled && object === 'person' && lbtn(t('actions.newTicket'), <SmsIcon size={16} strokeWidth={2} />, () => openSidePanel('record.create', { object: 'ticket' }), 'ticket')}
      {enabled && object === 'company' && lbtn(t('actions.newTicket'), <SmsIcon size={16} strokeWidth={2} />, () => openSidePanel('record.create', { object: 'ticket', defaults: { accountId: id } }), 'ticket')}
      {enabled && object === 'person' && canLink && <SendPaymentLinkButton personId={id} name={label} email={email} />}
      {enabled && object === 'purchaseOrder' && <PurchaseOrderStatusActions id={id} status={String(record.status ?? 'DRAFT')} />}
      {enabled && lbtn(t('actions.addTask'), <AddTaskIcon size={16} strokeWidth={2} />, () => focusComposer('task'), 'task')}
      <AskAiButton record={{ object, id, label }} />
      {enabled && <RecordHeaderActions object={object} id={id} label={label} extraItems={extra} />}
    </div>
    ) : (
    <div className="flex items-center gap-1.5">
      {enabled && primary && (
        <button type="button" onClick={runPrimary} className="inline-flex h-9 items-center gap-2.5 whitespace-nowrap rounded-[10px] bg-jade px-3.5 text-[14px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] hover:bg-jade-deep">
          {t(`primary.${primary.key}`)}
          <KbdChip tone="onPrimary">{primary.shortcut}</KbdChip>
        </button>
      )}
      <AskAiButton record={{ object, id, label }} />
      {enabled && phone && btn(t('actions.call'), <CallIcon size={16} />, dial)}
      {enabled && email && btn(t('actions.email'), <EmailIcon size={16} />, () => openSidePanel('email.composer', { links: [{ object, recordId: id }], to: [email] }))}
      {enabled && btn(`${t('actions.log')} · L`, <FilePenLine size={16} />, () => focusComposer('note'))}
      {enabled && btn(`${t('actions.addTask')} · T`, <CircleCheck size={16} />, () => focusComposer('task'))}
      {enabled && object === 'person' && canLink && btn(tp('action'), <PaymentsIcon size={16} />, () => setLinking(true))}
      {linking && <SendPaymentLinkDialog open onOpenChange={setLinking} personId={id} name={label} email={email} />}
      {enabled && <RecordHeaderActions object={object} id={id} label={label} extraItems={extra} />}
    </div>
    )
  );
}
