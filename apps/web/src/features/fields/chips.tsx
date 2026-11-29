'use client';

import { useParams } from 'next/navigation';
import { createContext, useContext, type ReactNode } from 'react';
import { Avatar, cn, getIcon, ApiIcon, CalendarIcon, ChatbotsIcon, EmailIcon, IconComponent, PersonIcon, SettingsIcon, UploadIcon, WorkflowsIcon } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { openSidePanel } from '@/shell/registry/side-panels';
import type { RefTarget } from './targets';
import { useTitle } from './titles';

const chipBase = 'inline-flex h-[var(--k-chip-h)] max-w-full min-w-0 items-center gap-1.5 rounded-full bg-surface-sunken pr-2.5 pl-1.5 text-sm font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] align-middle';
// Table cells draw references as an icon tile and plain text, as the record-index design does; pills elsewhere.
const plainBase = 'inline-flex max-w-full min-w-0 items-center gap-2 text-ink align-middle';

type ChipVariant = 'pill' | 'plain' | 'avatar';
const ChipVariantContext = createContext<ChipVariant>('pill');

/** Renders every chip inside as plain text with an icon tile (record tables). */
export function PlainChips({ children, avatarOnly }: { children: ReactNode; avatarOnly?: boolean }) {
  return <ChipVariantContext.Provider value={avatarOnly ? 'avatar' : 'plain'}>{children}</ChipVariantContext.Provider>;
}

export const usePlainChips = () => useContext(ChipVariantContext) !== 'pill';

function useChipBase() {
  return useContext(ChipVariantContext) !== 'pill' ? plainBase : chipBase;
}

/** The 20px square behind an object icon in plain chips. */
function IconTile({ children }: { children: ReactNode }) {
  return <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-surface-sunken text-fg-muted shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{children}</span>;
}

/** Shared chip frame. A link when `href` is given; `onOpen` lets the app open a side panel instead of navigating. `tile` puts the icon on a square in plain mode. */
export function EntityChip({ icon, children, href, onOpen, className, title, tile }: { icon?: ReactNode; children: ReactNode; href?: string; onOpen?: () => void; className?: string; title?: string; tile?: boolean }) {
  const plain = useContext(ChipVariantContext) !== 'pill';
  const base = plain ? plainBase : chipBase;
  const inner = (
    <>
      {icon && (plain && tile ? <IconTile>{icon}</IconTile> : <span className="inline-flex shrink-0 items-center">{icon}</span>)}
      <span className="truncate">{children}</span>
    </>
  );
  if (!href) return <span className={cn(base, className)} title={title}>{inner}</span>;
  return (
    <a
      href={href}
      title={title}
      className={cn(base, plain ? 'hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus' : 'hover:bg-seg-track focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus', className)}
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
const Dot = ({ name }: { name: string }) => {
  // Record tables draw owners as a 24px grey initials disc (record-index design); chips elsewhere keep the jade avatar.
  if (useContext(ChipVariantContext) !== 'pill') {
    const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
    return <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-divider text-sm font-semibold text-slate-strong">{ini}</span>;
  }
  return <span aria-hidden className="inline-flex"><Avatar name={name} size="xs" /></span>;
};

const PERSON_OBJECTS = new Set(['person', 'contact', 'lead', 'user']);

function useTenantSlug(): string {
  const p = useParams<{ tenant?: string }>();
  return p?.tenant ?? getTenant() ?? '';
}

/** A related record: avatar or object icon plus its label-identifier value; opens the side-panel preview. */
export function RecordChip({ object, id, labelOverride }: { object: string; id: string; labelOverride?: string }) {
  const tenant = useTenantSlug();
  const title = useTitle({ kind: 'record', object }, id);
  const base = useChipBase();
  const plain = useContext(ChipVariantContext) !== 'pill';
  const label = labelOverride ?? title.data?.label;
  if (!label) return <span className={cn(base, 'text-fg-subtle')} aria-busy>…</span>;
  const Icon = getIcon(title.data?.icon);
  const person = PERSON_OBJECTS.has(object);
  // In tables a related record is plain text, as drawn; chips elsewhere keep their icon.
  const icon = plain && !person ? undefined : person ? <Dot name={label} /> : <Icon size={12} aria-hidden className="text-fg-muted" />;
  return (
    <EntityChip tile={!person} href={`/${tenant}/objects/${object}/${id}`} icon={icon} onOpen={() => openSidePanel('record.preview', { object, id })}>
      {label}
    </EntityChip>
  );
}

export function MemberChip({ id, name }: { id: string; name?: string }) {
  const title = useTitle(name ? null : { kind: 'member' }, id);
  const label = name ?? title.data?.label;
  const base = useChipBase();
  const variant = useContext(ChipVariantContext);
  if (!label) return <span className={cn(base, 'text-fg-subtle')} aria-busy>…</span>;
  // Deal lists show the owner as the disc alone; the name stays for screen readers and the tooltip.
  if (variant === 'avatar') return <EntityChip icon={<Dot name={label} />} title={label}><span className="sr-only">{label}</span></EntityChip>;
  return <EntityChip icon={<Dot name={label} />}>{label}</EntityChip>;
}

export function ProgrammeChip({ id }: { id: string }) {
  const title = useTitle({ kind: 'programme' }, id);
  const Icon = getIcon('layers');
  const base = useChipBase();
  if (!title.data) return <span className={cn(base, 'text-fg-subtle')} aria-busy>…</span>;
  return <EntityChip tile icon={<Icon size={12} aria-hidden className="text-fg-muted" />}>{title.data.label}</EntityChip>;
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
