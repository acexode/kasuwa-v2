'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn, initials, type IconComponent } from '@kasuwa/ui';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { refTarget } from '@/features/fields/targets';
import { useTitle } from '@/features/fields/titles';

/** Objects whose rows are people: they get the 28px initials disc and the "via source" sub-line. */
export const PERSON_LIKE = new Set(['lead', 'person']);

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function RelText({ field, id }: { field: FieldMetadata; id: string }) {
  const target = refTarget(field);
  const title = useTitle(target?.kind === 'record' ? { kind: 'record', object: target.object } : null, id);
  return title.data?.label ? <span>{title.data.label}</span> : null;
}

/** Which fields feed the grey second line of a title cell, per object. Exported for tests. */
export function subLineFields(object: string, fields: FieldMetadata[]): { via?: FieldMetadata; parts: FieldMetadata[] } {
  const by = (api: string) => fields.find((f) => f.apiName === api && f.isActive);
  if (object === 'lead') return { via: by('source'), parts: [by('city')].filter((f): f is FieldMetadata => !!f) };
  if (object === 'person') return { parts: [by('jobTitle'), by('city')].filter((f): f is FieldMetadata => !!f) };
  if (object === 'opportunity') return { parts: [by('companyId'), by('city')].filter((f): f is FieldMetadata => !!f) };
  return { parts: [] };
}

/** "via Missed call · Ikeja, Lagos": only the parts the record has. */
export function SubLine({ object, fields, row, wrap }: { object: string; fields: FieldMetadata[]; row: RecordRow; wrap?: boolean }) {
  const t = useTranslations('views');
  const { via, parts } = subLineFields(object, fields);
  const nodes: ReactNode[] = [];
  if (via) {
    const v = row[via.apiName];
    const label = via.options?.find((o) => o.value === v)?.label ?? text(v);
    if (label) nodes.push(<span key="via">{t('viaSource', { source: label })}</span>);
  }
  for (const f of parts) {
    const v = row[f.apiName];
    if (f.type === 'RELATION' && typeof v === 'string') nodes.push(<RelText key={f.apiName} field={f} id={v} />);
    else if (text(v)) nodes.push(<span key={f.apiName}>{text(v)}</span>);
  }
  if (!nodes.length) return null;
  return <span className={cn("text-sm text-slate [&>span+span]:before:content-['_·_']", !wrap && 'truncate')}>{nodes}</span>;
}

/** The 28px initials disc of a person-like title cell. */
export function InitialsDisc({ name }: { name: string }) {
  return <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-divider text-sm font-semibold text-slate-strong">{initials(name || '?')}</span>;
}

export function TitleTile({ icon: Icon }: { icon?: IconComponent }) {
  if (!Icon) return null;
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-surface-sunken text-fg-muted shadow-[inset_0_0_0_1px_var(--k-ring-control)]"><Icon size={12} /></span>
  );
}
