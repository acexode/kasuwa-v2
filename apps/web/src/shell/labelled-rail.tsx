'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import {
  cn, getIcon, Popover, Tooltip, type IconComponent,
  AccountsIcon, CallIcon, ContactsIcon, ConversationsIcon, GridIcon, HomeIcon, InsightsBarsIcon, KasuwaIcon, OpportunitiesIcon,
  PaymentsIcon, QaInspectIcon, QueuesIcon, SettingsIcon, SmsIcon, WallboardIcon, WorkflowsIcon, ScriptsIcon, AuditLogIcon, DatabaseIcon, UserIcon,
} from '@kasuwa/ui';
import { RAIL_DESTINATIONS as DEFAULT_RAIL, RAIL_LIMIT, type RailKey } from '@kasuwa/shared/navigation-presets';
import { useAuth } from '@/lib/auth';
import { hrefFor, type ApiNavNode } from '@/features/navigation/nav-model';
import { useNavigationTree } from '@/features/navigation/use-navigation';
import type { NavItem } from './registry/nav';
import { isActive, RailNav, useRailModel } from './sidebar';
import { useMinWidth } from './use-min-width';

/** One rail destination. `navId` borrows the registered nav item's count, so badges stay in one place. */
export type RailDestination = { id: string; labelKey: string; /** A literal label (an item the admin renamed or added); wins over `labelKey`. */ label?: string; icon: IconComponent; href: (t: string) => string; match?: NavItem['match']; navId?: string; /** Other places that keep this destination lit (the call centre tabs keep Calls lit). */ also?: (t: string) => string[] };

export const D = {
  home: { id: 'home', labelKey: 'shell.rail.home', icon: HomeIcon, href: (t) => `/${t}`, match: 'exact', navId: 'home' },
  inbox: { id: 'inbox', labelKey: 'shell.rail.inbox', icon: ConversationsIcon, href: (t) => `/${t}/inbox`, navId: 'inbox' },
  contacts: { id: 'contacts', labelKey: 'shell.rail.contacts', icon: ContactsIcon, href: (t) => `/${t}/objects/person`, navId: 'object.person' },
  accounts: { id: 'accounts', labelKey: 'shell.rail.accounts', icon: AccountsIcon, href: (t) => `/${t}/objects/company`, navId: 'object.company' },
  deals: { id: 'deals', labelKey: 'shell.rail.deals', icon: OpportunitiesIcon, href: (t) => `/${t}/objects/opportunity`, navId: 'object.opportunity' },
  tickets: { id: 'tickets', labelKey: 'shell.rail.tickets', icon: SmsIcon, href: (t) => `/${t}/service`, navId: 'service' },
  calls: { id: 'calls', labelKey: 'shell.rail.calls', icon: CallIcon, href: (t) => `/${t}/calls`, navId: 'calls', also: (t) => [`/${t}/scripts`, `/${t}/queues`, `/${t}/wallboards`, `/${t}/qa`, `/${t}/revenue/gamification`] },
  reports: { id: 'reports', labelKey: 'shell.rail.reports', icon: InsightsBarsIcon, href: (t) => `/${t}/reports`, navId: 'reports' },
  scripts: { id: 'scripts', labelKey: 'shell.rail.scripts', icon: ScriptsIcon, href: (t) => `/${t}/scripts` },
  queues: { id: 'queues', labelKey: 'shell.rail.queues', icon: QueuesIcon, href: (t) => `/${t}/queues` },
  wallboard: { id: 'wallboard', labelKey: 'shell.rail.wallboard', icon: WallboardIcon, href: (t) => `/${t}/wallboards`, navId: 'wallboards' },
  qa: { id: 'qa', labelKey: 'shell.rail.qa', icon: QaInspectIcon, href: (t) => `/${t}/qa`, navId: 'qa' },
  agents: { id: 'agents', labelKey: 'shell.rail.agents', icon: ContactsIcon, href: (t) => `/${t}/settings/members` },
  customers: { id: 'customers', labelKey: 'shell.rail.customers', icon: ContactsIcon, href: (t) => `/${t}/objects/person`, navId: 'object.person' },
  sales: { id: 'sales', labelKey: 'shell.rail.sales', icon: OpportunitiesIcon, href: (t) => `/${t}/objects/opportunity`, navId: 'object.opportunity' },
  payments: { id: 'payments', labelKey: 'shell.rail.payments', icon: PaymentsIcon, href: (t) => `/${t}/payments`, navId: 'payments' },
  users: { id: 'users', labelKey: 'shell.rail.users', icon: UserIcon, href: (t) => `/${t}/settings/members` },
  data: { id: 'data', labelKey: 'shell.rail.data', icon: DatabaseIcon, href: (t) => `/${t}/settings/data-model` },
  automation: { id: 'automation', labelKey: 'shell.rail.automation', icon: WorkflowsIcon, href: (t) => `/${t}/workflows`, navId: 'workflows' },
  billing: { id: 'billing', labelKey: 'shell.rail.billing', icon: PaymentsIcon, href: (t) => `/${t}/settings/usage` },
  audit: { id: 'audit', labelKey: 'shell.rail.audit', icon: AuditLogIcon, href: (t) => `/${t}/settings/audit` },
} satisfies Record<string, RailDestination>;

/** The app-frame design's "rail by role": only the places a role visits every day; the rest is behind More and ⌘K. */
export const RAIL_BY_ROLE: Record<'sales' | 'agent' | 'supervisor' | 'owner' | 'admin', RailDestination[]> = {
  sales: [D.home, D.inbox, D.contacts, D.accounts, D.deals, D.tickets, D.calls, D.reports],
  agent: [D.home, D.inbox, D.contacts, D.tickets, D.calls, D.scripts, D.reports],
  supervisor: [D.home, D.inbox, D.queues, D.wallboard, D.qa, D.reports, D.agents],
  owner: [D.home, D.inbox, D.customers, D.sales, D.payments, D.reports],
  admin: [D.home, D.users, D.data, D.automation, D.billing, D.audit],
};

/**
 * The rail the Navigation editor describes: the first RAIL_LIMIT visible top-level items of the workspace menu, in its order.
 * Items seeded from a sidebar destination keep that destination's drawn icon, badge and translated label (until an admin renames
 * them); anything else an admin added uses its own label and icon. Returns null for a workspace with no menu yet.
 */
export function railFromTree(tenantTree: ApiNavNode[] | undefined, tenant: string): RailDestination[] | null {
  if (!tenantTree?.length) return null;
  const out: RailDestination[] = [];
  for (const n of tenantTree) {
    if (out.length >= RAIL_LIMIT) break;
    if (n.type === 'FOLDER' || n.type === 'SECTION' || !hrefFor(n, tenant)) continue;
    const key = typeof n.target.rail === 'string' ? (n.target.rail as RailKey) : undefined;
    const known = key ? (D as Record<string, RailDestination>)[key] : undefined;
    if (known) {
      out.push(n.label === DEFAULT_RAIL[key as RailKey]?.label ? known : { ...known, label: n.label });
    } else {
      out.push({ id: `nav.${n.id}`, labelKey: '', label: n.label, icon: getIcon(n.icon), href: (t) => hrefFor(n, t) ?? `/${t}`, match: n.type === 'OBJECT' ? undefined : 'exact' });
    }
  }
  return out;
}

/** Picks the rail from the member's role name. Unknown roles (and workspace admins, who still sell) get the sales rail. */
export function railRole(role: string | null | undefined): keyof typeof RAIL_BY_ROLE {
  const r = (role ?? '').toLowerCase();
  if (/supervisor|team ?lead/.test(r)) return 'supervisor';
  if (/agent/.test(r)) return 'agent';
  if (/owner|sme/.test(r)) return 'owner';
  if (/^instance admin|system admin/.test(r)) return 'admin';
  return 'sales';
}

const itemBase = 'relative flex w-16 flex-col items-center justify-center gap-1 rounded-[10px] text-[12px] leading-none font-medium text-rail-text outline-none hover:text-rail-text-strong focus-visible:ring-2 focus-visible:ring-jade-glow h-14 max-lg:h-12';
const itemActive = 'bg-rail-active-bg font-semibold text-white shadow-[inset_0_0_0_1px_var(--k-rail-active-ring)] hover:text-white';

/** Champagne count pill on a rail item. */
function RailBadge({ value }: { value: number | string }) {
  return (
    <span className="absolute top-1 right-3 box-border h-4 min-w-4 rounded-full bg-rail-attention-bg px-1 text-center text-[12px] leading-4 font-bold text-rail-attention-fg tabular-nums shadow-[0_0_0_2px_var(--k-rail)]">
      {value}
    </span>
  );
}

/** Icon over label; below 1024px the label hides and a tooltip names the place. */
function RailEntry({ label, icon: Icon, current, badge, wide, children }: { label: string; icon: IconComponent; current: boolean; badge?: number | string; wide: boolean; children: (inner: ReactNode, className: string) => ReactNode }) {
  const inner = (
    <>
      <Icon size={20} strokeWidth={1.9} aria-hidden className={cn('shrink-0', current && 'text-jade-glow')} />
      <span className="max-lg:sr-only">{label}</span>
      {badge ? <RailBadge value={badge} /> : null}
    </>
  );
  const el = children(inner, cn(itemBase, current && itemActive));
  return wide ? el : <Tooltip content={label} side="right">{el}</Tooltip>;
}

/** The 72px obsidian rail (app frame, Relay family rebuild): logo, the role's destinations, then More and Settings. It never collapses. */
export function LabelledRail({ tenant }: { tenant: string }) {
  const t = useTranslations();
  const pathname = usePathname();
  const { state } = useAuth();
  const model = useRailModel(tenant);
  const [moreOpen, setMoreOpen] = useState(false);
  const wide = useMinWidth(1024);
  const role = state.status === 'authenticated' ? state.me.memberships.find((m) => m.slug === tenant)?.role : undefined;
  const tree = useNavigationTree(state.status === 'authenticated');
  // A workspace with a menu follows it; one without keeps the role-based default rail.
  const items = railFromTree(tree.data?.tenant, tenant) ?? RAIL_BY_ROLE[railRole(role)];
  const nav = new Map([...model.pinned, ...model.favourites, ...model.hubs.flatMap((h) => h.items), ...model.bottom].map((i) => [i.id, i]));
  // Deepest match wins, so Deals stays lit on a deal's page and Home only on the home page.
  const settingsHref = `/${tenant}/settings`;
  const best = items
    .filter((d) => isActive(pathname, d.href(tenant), d.match) || (d.also?.(tenant) ?? []).some((h) => isActive(pathname, h, undefined)))
    .sort((a, b) => b.href(tenant).length - a.href(tenant).length)[0];
  const inSettings = !best && isActive(pathname, settingsHref, undefined);
  const moreCurrent = moreOpen || (!best && !inSettings);

  return (
    <nav aria-label={t('shell.railLabel')} className="k-rail-scope z-sidebar hidden w-[72px] shrink-0 flex-col items-center gap-1 border-r border-rail-border py-3 md:flex">
      <Link href={`/${tenant}`} aria-label={t('shell.rail.logo')} className="mb-3 flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-rail-card text-white shadow-[inset_0_0_0_1px_var(--k-rail-kbd-ring)] outline-none focus-visible:ring-2 focus-visible:ring-jade-glow">
        <KasuwaIcon size={18} aria-hidden />
      </Link>
      <div className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto">
        {items.map((d) => {
          const current = d === best;
          const ni = d.navId ? nav.get(d.navId) : undefined;
          return (
            <RailEntry key={d.id} label={d.label ?? t(d.labelKey)} icon={d.icon} current={current} badge={ni?.badge} wide={wide}>
              {(inner, className) => <Link href={d.href(tenant)} aria-current={current ? 'page' : undefined} className={className}>{inner}</Link>}
            </RailEntry>
          );
        })}
      </div>
      <span className="flex-1" />
      <Popover
        open={moreOpen}
        onOpenChange={setMoreOpen}
        side="right"
        align="end"
        sideOffset={8}
        className="k-rail-scope flex max-h-[min(720px,calc(100dvh-24px))] w-[264px] flex-col gap-2.5 overflow-hidden rounded-xl border-0 p-2.5 shadow-[0_0_0_1px_var(--k-rail-active-ring),var(--k-shadow-overlay)]"
        trigger={
          <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-label={t('shell.rail.more')} className={cn(itemBase, moreCurrent && !moreOpen && 'text-rail-text-strong', moreOpen && itemActive)}>
            <GridIcon size={20} strokeWidth={1.9} aria-hidden className={cn('shrink-0', moreOpen && 'text-jade-glow')} />
            <span className="max-lg:sr-only">{t('shell.rail.more')}</span>
          </button>
        }
      >
        <RailNav tenant={tenant} onNavigate={() => setMoreOpen(false)} />
      </Popover>
      <RailEntry label={t('shell.rail.settings')} icon={SettingsIcon} current={inSettings} wide={wide}>
        {(inner, className) => <Link href={settingsHref} aria-current={inSettings ? 'page' : undefined} className={className}>{inner}</Link>}
      </RailEntry>
    </nav>
  );
}
