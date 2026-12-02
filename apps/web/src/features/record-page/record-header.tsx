'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Avatar, getIcon, EditIcon, ChevronLeftIcon } from '@kasuwa/ui';
import { RelChip } from '@/features/activities/linked-chips';
import { isFieldEditable, sameValue } from '@/features/fields/codec';
import { FieldDisplay, isEmptyValue } from '@/features/fields/field-display';
import { FieldInput } from '@/features/fields/field-input';
import { labelOf } from '@/features/fields/titles';
import { refTarget } from '@/features/fields/targets';
import type { FieldMetadata, ObjectMetadata, RecordRow } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { useMemberCard } from '@/lib/member-profile';
import { useRecordUpdate } from './use-record-update';

/** How the owner says their name, from their profile card; nothing when they have not set one. */
function OwnerGuide({ id }: { id: string }) {
  const card = useMemberCard(id);
  return card?.pronunciation ? <span className="ml-1 text-slate" title={card.jobTitle ?? undefined}>({card.pronunciation})</span> : null;
}

const PERSON_OBJECTS = new Set(['person', 'contact', 'lead', 'user']);
const SUMMARY_TYPES = new Set(['TEXT', 'SELECT', 'RELATION', 'PHONES', 'EMAILS', 'CURRENCY', 'DATE', 'NUMBER', 'ADDRESS']);
const OWNER = /owner|assign/i;

/** Pure: the fields that make up the one-line summary under the title (max `limit`, label field and long text excluded). */
export function summaryFields(objectMeta: { fields: FieldMetadata[]; labelIdentifierField?: string | null }, record: RecordRow, limit = 5, skipContact = false): FieldMetadata[] {
  return objectMeta.fields
    .filter((f) => !(skipContact && (f.type === 'PHONES' || f.type === 'EMAILS' || f.type === 'ADDRESS' || f.apiName === 'preferredLanguage')))
    .filter((f) => f.isActive && !f.isSystem && f.apiName !== objectMeta.labelIdentifierField && f.apiName !== 'programmeId' && SUMMARY_TYPES.has(f.type) && !isEmptyValue(record[f.apiName]))
    .sort((a, b) => a.position - b.position)
    .slice(0, limit);
}

export type RecordHeaderProps = {
  object: string;
  objectMeta: ObjectMetadata & { fields: FieldMetadata[] };
  recordId: string;
  record: RecordRow;
  /** `page` uses an h1 and the full header; `panel` an h2 and a compact one. */
  variant?: 'page' | 'panel';
  /** The action cluster at the right of the title row. */
  actions?: ReactNode;
  /** Prev / next controls, shown at the right of the kicker row. */
  nav?: ReactNode;
  /** Badge beside the title (VIP). */
  badge?: ReactNode;
  /** Status chips under the summary line. */
  chips?: ReactNode;
  deleted?: boolean;
};

/** Kicker row, avatar or object tile, 32px title (click to edit), one-line summary, then the actions. */
export function RecordHeader({ object, objectMeta, recordId, record, variant = 'page', actions, nav, badge, chips, deleted }: RecordHeaderProps) {
  const t = useTranslations('fields');
  const tw = useTranslations('recordPage.ws');
  const router = useRouter();
  const update = useRecordUpdate(object, recordId);
  const [editing, setEditing] = useState(false);
  const labelField = objectMeta.fields.find((f) => f.apiName === objectMeta.labelIdentifierField);
  const label = labelOf(objectMeta, record, recordId.slice(0, 8));
  const Icon = getIcon(objectMeta.icon ?? undefined);
  const canEdit = !!labelField && isFieldEditable(labelField) && !deleted;
  const Heading = variant === 'page' ? 'h1' : 'h2';
  const person = PERSON_OBJECTS.has(object) || !objectMeta.icon;

  const save = (v: unknown) => {
    setEditing(false);
    if (labelField && !sameValue(v, record[labelField.apiName])) update.mutate({ [labelField.apiName]: v }, { onError: (e) => notify.error(e, t('saveFailed')) });
  };

  const parts = summaryFields(objectMeta, record, variant === 'page' ? 5 : 3, variant === 'page').map((f) => {
    const target = refTarget(f);
    const v = record[f.apiName];
    const node = target?.kind === 'record' && typeof v === 'string'
      ? <><RelChip object={target.object} id={v} size="md" plain={variant === 'page' ? (OWNER.test(f.apiName) ? 'ink' : 'link') : undefined} className={variant === 'page' ? undefined : 'font-medium'} />{OWNER.test(f.apiName) && <OwnerGuide id={v} />}</>
      : <span className="tabular-nums"><FieldDisplay field={f} value={v} mode="compact" /></span>;
    return <span key={f.id} className="inline-flex items-center">{OWNER.test(f.apiName) ? <>{tw('owner')}&nbsp;</> : null}{node}</span>;
  });

  return (
    <header className={variant === 'page' ? 'relative border-b border-ring px-7 pb-[18px] pt-4 max-md:bg-surface max-md:px-4 max-md:pt-0 md:flex md:flex-col md:gap-4 md:rounded-card md:border-b-0 md:bg-surface md:px-6 md:py-5 md:shadow-[var(--k-shadow-card)]' : 'flex flex-col gap-2'}>
      {variant === 'page' && (
        <div className="flex h-[26px] items-center justify-between max-md:h-12 md:absolute md:top-5 md:right-6 md:z-[1] md:h-9">
          <span className="flex items-center gap-1 md:hidden text-xs font-medium uppercase tracking-[0.06em] text-slate max-md:text-[14px] max-md:font-normal max-md:tracking-normal max-md:normal-case">
            <button type="button" aria-label={tw('back')} onClick={() => router.back()} className="-ml-3 flex size-11 items-center justify-center rounded-[10px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-jade-glow md:hidden"><ChevronLeftIcon size={20} aria-hidden /></button>
            {objectMeta.labelSingular}{deleted ? ` · ${tw('deletedKicker')}` : ''}
          </span>
          {nav}
        </div>
      )}
      <div className={variant === 'page' ? 'mt-1.5 flex flex-wrap items-center gap-4 max-md:mt-0 max-md:gap-3 md:mt-0 md:items-start' : 'flex items-start gap-3'}>
        {person
          ? <Avatar name={label} size={variant === 'page' ? 'lg' : 'md'} className="max-md:size-12 max-md:rounded-[12px] max-md:text-[16px] max-md:font-bold md:size-14 md:bg-divider md:text-[16px] md:font-semibold md:text-slate-strong" />
          : <span className={`grid shrink-0 place-items-center rounded-xl ${variant === 'page' ? 'size-12' : 'size-9'} bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)] max-md:size-12 max-md:rounded-[12px]`}><Icon size={variant === 'page' ? 20 : 18} aria-hidden /></span>}
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5 max-md:flex-[1_1_0%] max-md:gap-0.5 md:gap-1 md:pr-56">
          {editing && labelField ? (
            <FieldInput field={labelField} value={record[labelField.apiName]} onCommit={save} onCancel={() => setEditing(false)} />
          ) : (
            <div className="group flex items-center gap-1">
              <Heading className={variant === 'page' ? 'm-0 truncate rounded-md text-[32px] font-semibold leading-[1.15] tracking-[-0.025em] text-ink max-md:text-[21px] max-md:tracking-[-0.01em] md:text-[24px] md:leading-[1.25] md:tracking-[-0.02em]' : 'm-0 text-[20px] font-semibold leading-[1.25] tracking-[-0.015em] text-ink'}>{label}</Heading>
              {badge}
              {canEdit && (
                <button type="button" aria-label={t('edit', { field: labelField!.label })} onClick={() => setEditing(true)} className="shrink-0 rounded p-1 text-fg-subtle opacity-0 hover:bg-surface-active hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
                  <EditIcon size={12} aria-hidden />
                </button>
              )}
            </div>
          )}
          {parts.length > 0 && (
            <p className={`m-0 flex flex-wrap items-center leading-[1.5] text-slate-strong ${variant === 'page' ? 'text-[14px] max-md:text-[13.5px] max-md:text-slate md:leading-[normal]' : 'text-[13px]'}`}>
              {parts.map((p, i) => <span key={i} className="inline-flex items-center">{i > 0 && <span aria-hidden className="text-slate-strong">&nbsp;·&nbsp;</span>}{p}</span>)}
            </p>
          )}
          {chips}
        </div>
        {actions && (variant === 'page' ? <div className="min-w-0 md:basis-full md:order-last">{actions}</div> : actions)}
      </div>
    </header>
  );
}
