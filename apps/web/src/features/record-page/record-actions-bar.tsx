'use client';

import { CircleCheck, FilePenLine, LayoutPanelLeft, Mail, Phone, Star, WandSparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { IconButton, type MenuItem } from '@kasuwa/ui';
import { AskAiButton } from '@/features/ai/ask-ai-button';
import { emailsToList, phonesToList } from '@/features/fields/codec';
import { post, useAct } from '@/features/telephony/hooks';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { useShortcut } from '@/shell/shortcuts';
import { openSidePanel } from '@/shell/registry/side-panels';
import { focusComposer } from './composer';
import { RecordHeaderActions } from './record-header-actions';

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
  favourite: boolean;
  onToggleFavourite: () => void;
  onCustomise?: () => void;
};

/** Header action cluster: one primary action, then Ask AI, Call, Email, Log, Task and the More menu. Deleted records keep only Ask AI. */
export function RecordActionsBar({ object, id, label, record, fields, deleted, favourite, onToggleFavourite, onCustomise }: RecordActionsBarProps) {
  const t = useTranslations('recordPage.ws');
  const tr = useTranslations('recordPage.record');
  const tl = useTranslations('recordPage.layout');
  const ta = useTranslations('ai');
  const phoneField = fields.find((f) => f.type === 'PHONES');
  const emailField = fields.find((f) => f.type === 'EMAILS');
  const phone = phoneField ? phonesToList(record[phoneField.apiName])[0] : undefined;
  const email = emailField ? emailsToList(record[emailField.apiName])[0] : undefined;
  const call = useAct(() => post('/telephony/calls/click-to-call', { to: phone, ...(object === 'person' ? { personId: id } : object === 'company' ? { companyId: id } : {}) }), { success: t('callPlaced') });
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

  const extra: MenuItem[] = [
    { label: favourite ? tr('unfavourite') : tr('favourite'), icon: <Star size={14} aria-hidden />, onSelect: onToggleFavourite },
    { label: ta('summarise'), icon: <WandSparkles size={14} aria-hidden />, onSelect: () => openSidePanel('ai.summary', { object, id }) },
    ...(onCustomise && !deleted ? [{ label: tl('customise'), icon: <LayoutPanelLeft size={14} aria-hidden />, onSelect: onCustomise } satisfies MenuItem] : []),
  ];
  const btn = (title: string, icon: ReactNode, onClick: () => void, key?: string) => (
    <IconButton key={key ?? title} label={title} title={title} variant="secondary" className={iconBtn} icon={icon} onClick={onClick} />
  );
  return (
    <div className="flex items-center gap-1.5">
      {enabled && primary && (
        <button type="button" onClick={runPrimary} className="inline-flex h-9 items-center gap-2.5 whitespace-nowrap rounded-[10px] bg-jade px-3.5 text-[14px] font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] hover:bg-jade-deep">
          {t(`primary.${primary.key}`)}
          <span className="font-mono text-[11px] font-medium text-white/70">{primary.shortcut}</span>
        </button>
      )}
      <AskAiButton record={{ object, id, label }} />
      {enabled && phone && btn(t('actions.call'), <Phone size={16} />, () => call.mutate(undefined))}
      {enabled && email && btn(t('actions.email'), <Mail size={16} />, () => openSidePanel('email.composer', { links: [{ object, recordId: id }], to: [email] }))}
      {enabled && btn(`${t('actions.log')} · L`, <FilePenLine size={16} />, () => focusComposer('note'))}
      {enabled && btn(`${t('actions.addTask')} · T`, <CircleCheck size={16} />, () => focusComposer('task'))}
      {enabled && <RecordHeaderActions object={object} id={id} label={label} extraItems={extra} />}
    </div>
  );
}
