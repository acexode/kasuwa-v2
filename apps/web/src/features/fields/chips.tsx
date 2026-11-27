'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { Avatar, cn, getIcon, ApiIcon, CalendarIcon, ChatbotsIcon, EmailIcon, IconComponent, PersonIcon, SettingsIcon, UploadIcon, WorkflowsIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { openSidePanel } from '@/shell/registry/side-panels';
import type { RefTarget } from './targets';
import { useTitle } from './titles';

const chipBase = 'inline-flex h-[var(--k-chip-h)] max-w-full min-w-0 items-center gap-1.5 rounded-full bg-surface-sunken pr-2.5 pl-1.5 text-sm font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] align-middle';

/** Shared chip frame. A link when `href` is given; `onOpen` lets the app open a side panel instead of navigating. */
export function EntityChip({ icon, children, href, onOpen, className, title }: { icon?: ReactNode; children: ReactNode; href?: string; onOpen?: () => void; className?: string; title?: string }) {
  const inner = (
    <>
      {icon && <span className="inline-flex shrink-0 items-center">{icon}</span>}
      <span className="truncate">{children}</span>
    </>
  );
  if (!href) return <span className={cn(chipBase, className)} title={title}>{inner}</span>;
  return (
    <a
      href={href}
      title={title}
      className={cn(chipBase, 'hover:bg-seg-track focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus', className)}
      onClick={(e) => {
        e.stopPropagation();
        if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {inner}
    </a>
  );
}

/** Decorative avatar: the label next to it already names the chip, so hide it from assistive tech. */
const Dot = ({ name }: { name: string }) => <span aria-hidden className="inline-flex"><Avatar name={name} size="xs" /></span>;

const PERSON_OBJECTS = new Set(['person', 'contact', 'lead', 'user']);

function useTenantSlug(): string {
  const p = useParams<{ tenant?: string }>();
  return p?.tenant ?? getTenant() ?? '';
}

/** A related record: avatar or object icon plus its label-identifier value; opens the side-panel preview. */
export function RecordChip({ object, id, labelOverride }: { object: string; id: string; labelOverride?: string }) {
  const tenant = useTenantSlug();
  const title = useTitle({ kind: 'record', object }, id);
  const label = labelOverride ?? title.data?.label;
  if (!label) return <span className={cn(chipBase, 'text-fg-subtle')} aria-busy>…</span>;
  const Icon = getIcon(title.data?.icon);
  const icon = PERSON_OBJECTS.has(object) ? <Dot name={label} /> : <Icon size={14} aria-hidden className="text-fg-muted" />;
  return (
    <EntityChip href={`/${tenant}/objects/${object}/${id}`} icon={icon} onOpen={() => openSidePanel('record.preview', { object, id })}>
      {label}
    </EntityChip>
  );
}

export function MemberChip({ id, name }: { id: string; name?: string }) {
  const title = useTitle(name ? null : { kind: 'member' }, id);
  const label = name ?? title.data?.label;
  if (!label) return <span className={cn(chipBase, 'text-fg-subtle')} aria-busy>…</span>;
  return <EntityChip icon={<Dot name={label} />}>{label}</EntityChip>;
}

export function ProgrammeChip({ id }: { id: string }) {
  const title = useTitle({ kind: 'programme' }, id);
  const Icon = getIcon('layers');
  if (!title.data) return <span className={cn(chipBase, 'text-fg-subtle')} aria-busy>…</span>;
  return <EntityChip icon={<Icon size={14} aria-hidden className="text-fg-muted" />}>{title.data.label}</EntityChip>;
}

/** Chip for any resolved target kind. */
export function RefChip({ target, id }: { target: RefTarget; id: string }) {
  switch (target.kind) {
    case 'record': return <RecordChip object={target.object} id={id} />;
    case 'member': return <MemberChip id={id} />;
    case 'programme': return <ProgrammeChip id={id} />;
  }
}

const SOURCE_ICON: Record<string, IconComponent> = { MANUAL: PersonIcon, API: ApiIcon, IMPORT: UploadIcon, WORKFLOW: WorkflowsIcon, AGENT: ChatbotsIcon, SYSTEM: SettingsIcon, EMAIL: EmailIcon, CALENDAR: CalendarIcon };

export type ActorLike = { source?: string; id?: string | null; name?: string };

/** Who did it: an avatar for people, a source icon for machines. Never raw JSON. */
export function ActorChip({ actor, sourceLabel }: { actor: ActorLike; sourceLabel?: (source: string) => string }) {
  const source = actor.source ?? 'SYSTEM';
  const Icon = SOURCE_ICON[source] ?? SettingsIcon;
  const name = actor.name?.trim() || sourceLabel?.(source) || source;
  const person = source === 'MANUAL' && !!actor.name;
  return (
    <EntityChip
      title={sourceLabel?.(source) ?? source}
      icon={person ? <Dot name={name} /> : <Icon size={14} aria-hidden className="text-fg-muted" />}
    >
      {name}
    </EntityChip>
  );
}
