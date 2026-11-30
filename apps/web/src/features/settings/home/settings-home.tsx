'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { getIcon, SearchIcon, cn } from '@kasuwa/ui';
import { whatsappIsOn } from '@/features/notifications/preferences-page';
import { usePreferences as useNotificationPreferences } from '@/features/notifications/use-notifications';
import { Pill, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { SettingsPage } from '../chrome';
import { SETTINGS_GROUP_ICONS } from '../nav/group-icons';
import type { SettingsGroupView, SettingsPage as Page } from '../nav/registry';
import { useSettingsNav } from '../nav/settings-shell';
import { useMyProfile } from '../profile/use-profile';
import { useData } from '../security/use-s1';

type Workspace = { name: string; slug: string; defaultCurrency: string; defaultTimeZone: string };
const AUDIT_VERBS = ['changed', 'updated', 'created', 'added', 'deleted', 'removed', 'enabled', 'disabled', 'invited', 'revoked', 'connected', 'disconnected', 'published', 'restored', 'exported', 'imported'];

/** Pure: turns an audit code into a short phrase, e.g. `admin.payment_settlement_changed` → "changed payment settlement". The raw code stays in the title. */
export function auditPhrase(type: string): string {
  const parts = type.split('.');
  const words = (parts.pop() ?? type).split(/[_-]+/).filter(Boolean);
  const verbAt = words.findIndex((w) => AUDIT_VERBS.includes(w));
  // "role.updated": the last part is only a verb, so the area before it is the noun.
  if (verbAt === 0 && words.length === 1 && parts.length) return [words[0], ...parts[parts.length - 1]!.split(/[_-]+/)].join(' ');
  if (verbAt <= 0) return words.join(' ');
  const verb = words[verbAt]!;
  return [verb, ...words.slice(0, verbAt), ...words.slice(verbAt + 1)].join(' ');
}

type AuditEvent = { id: string; type: string; createdAt?: string; occurredAt?: string; actor: { type: string; id: string; name?: string } };

/** The three columns of group cards in the design: pages of one group stay together, shorter groups stack. */
const COLUMNS: string[][] = [['you', 'workspace'], ['data', 'channels', 'layouts'], ['ai', 'integrations', 'compliance', 'instance-admin']];

type Attention = { id: string; title: string; text: string; tag: string; action: string; href: string };

function GroupCard({ g, tenant, meta }: { g: SettingsGroupView; tenant: string; meta: Record<string, { text: string; tone: PillTone }> }) {
  const tr = useTranslations();
  const t = useTranslations('settingsNav');
  const Icon = getIcon(SETTINGS_GROUP_ICONS[g.group as keyof typeof SETTINGS_GROUP_ICONS]);
  return (
    <section data-group={g.group} className="flex min-w-0 flex-col rounded-card bg-surface p-5 pb-3 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-3 pb-2">
        <span className="flex size-9 flex-none items-center justify-center rounded-menu bg-field text-slate-strong"><Icon size={18} /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">{tr(g.labelKey)}</h2>
          <span className="text-[13px] text-slate">{tr(g.descKey)}</span>
        </span>
        <span className="text-[13px] text-slate tabular-nums" aria-label={t('pageCount', { count: g.pages.length })}>{g.pages.length}</span>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {g.pages.map((p: Page) => {
          const m = meta[p.id];
          return (
            <li key={p.id}>
              <Link href={p.href(tenant)} className="flex min-h-9 items-center gap-3 rounded-menu py-1.5 text-[14px] font-medium text-ink no-underline hover:text-jade-text">
                <span className="min-w-0 flex-1 truncate">{p.labelKey ? tr(p.labelKey) : (p.label ?? p.id)}</span>
                {m && <Pill tone={m.tone}>{m.text}</Pill>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Settings home: the workspace at a glance, what needs attention, recent changes and every page by group. */
export function SettingsHome() {
  const t = useTranslations('settingsNav');
  const ty = useTranslations('you.home');
  const { tenant } = useParams<{ tenant: string }>();
  const nav = useSettingsNav();
  const { state } = useAuth();
  const f = useFormat();
  const profile = useMyProfile();
  const tfa = useData<{ totpEnabled: boolean }>('/me/security/2fa');
  const workspaceQ = useData<Workspace>('/workspace');
  const members = useData<unknown[]>('/members/admin');
  const nprefs = useNotificationPreferences();
  const audit = useQuery({
    queryKey: qk(getTenant(), 'settings-home', 'audit'),
    retry: false,
    queryFn: async () => (await api.get<{ data: AuditEvent[] }>('/audit/events?limit=3')).data,
  });
  const membership = state.me?.memberships.find((m) => m.slug === tenant);
  const workspace = workspaceQ.data?.name ?? membership?.name ?? tenant;
  const groups = nav?.groups ?? [];
  const count = groups.reduce((n, g) => n + g.pages.length, 0);
  const base = `/${tenant}/settings`;
  const whatsapp = !!nprefs.data && whatsappIsOn(nprefs.data);

  const attention: Attention[] = [];
  if (tfa.data && !tfa.data.totpEnabled) attention.push({ id: 'tfa', title: ty('tfaTitle'), text: ty('tfaText'), tag: t('pages.profile-security'), action: ty('tfaAction'), href: `${base}/profile/security` });
  if (profile.data && !profile.data.emailVerifiedAt) attention.push({ id: 'email', title: ty('emailTitle'), text: ty('emailText', { email: profile.data.email }), tag: t('pages.profile'), action: ty('emailAction'), href: `${base}/profile` });
  if (profile.data && !profile.data.phone && whatsapp) attention.push({ id: 'phone', title: ty('phoneTitle'), text: ty('phoneText'), tag: t('pages.notifications'), action: ty('phoneAction'), href: `${base}/profile#phone` });

  const meta: Record<string, { text: string; tone: PillTone }> = {};
  if (profile.data && !profile.data.emailVerifiedAt) meta.profile = { text: t('meta.emailNotVerified'), tone: 'champagne' };
  if (tfa.data && !tfa.data.totpEnabled) meta['profile-security'] = { text: t('meta.tfaOff'), tone: 'champagne' };

  const byId = new Map<string, SettingsGroupView>(groups.map((g) => [g.group, g]));
  const columns = COLUMNS.map((ids) => ids.map((id) => byId.get(id)).filter((g): g is SettingsGroupView => !!g));
  const facts: [string, string][] = [
    [ty('currency'), workspaceQ.data?.defaultCurrency ?? '—'],
    [ty('timeZone'), workspaceQ.data?.defaultTimeZone?.split('/').pop()?.replace(/_/g, ' ') ?? '—'],
    ...(members.data ? [[ty('members'), f.number(members.data.length)] as [string, string]] : []),
  ];

  return (
    <SettingsPage title={t('title')} description={t('homeSub', { workspace, count, groups: groups.length })} wide>
      <div className="flex flex-col gap-5">
        <section className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
          <span aria-hidden className="flex size-14 flex-none items-center justify-center rounded-nav bg-rail text-[20px] font-bold text-fg-on-primary">
            {workspace.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-1">
            <span className="text-[18px] font-semibold tracking-[-0.01em]">{workspace}</span>
            <span className="truncate text-[13px] text-slate">{[workspaceQ.data?.slug ?? tenant, workspaceQ.data?.defaultCurrency, workspaceQ.data?.defaultTimeZone].filter(Boolean).join(' · ')}</span>
          </span>
          <dl className="m-0 flex gap-8 max-sm:gap-5">
            {facts.map(([k, v]) => (
              <div key={k} className="flex flex-col gap-0.5 border-l border-divider pl-8 max-sm:pl-5">
                <dt className="text-[12px] text-slate">{k}</dt>
                <dd className="m-0 text-[14px] font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <button
          type="button"
          onClick={nav?.openSearch}
          className="flex h-[52px] items-center gap-3 rounded-card bg-surface px-4 text-left text-[16px] text-slate shadow-[0_0_0_1px_var(--k-ring)] outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <SearchIcon size={18} />
          <span className="min-w-0 flex-1 truncate">{t('searchPages', { count })}</span>
          <span className="rounded-chip px-1.5 font-mono text-[12px] leading-5 text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">/</span>
        </button>

        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start gap-5 max-xl:grid-cols-1">
          <section className="flex flex-col rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-center gap-2 border-b border-divider px-6 py-4">
              <span aria-hidden className={cn('size-2 rounded-full', attention.length ? 'bg-champagne' : 'bg-jade')} />
              <h2 className="m-0 flex-1 text-[14px] font-semibold">{ty('attention')}</h2>
              <span className="text-[13px] text-slate">{attention.length ? ty('items', { count: attention.length }) : ty('allClear')}</span>
            </div>
            {attention.length === 0 && <p className="m-0 px-6 py-5 text-[14px] text-slate">{ty('nothing')}</p>}
            {attention.map((a) => (
              <div key={a.id} className="flex items-center gap-4 border-b border-divider px-6 py-4 last:border-b-0 max-sm:flex-wrap">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[14px] font-semibold">{a.title}</span>
                  <span className="text-[13px] leading-normal text-slate-strong">{a.text}</span>
                </span>
                <span className="text-[13px] text-slate">{a.tag}</span>
                <Link href={a.href} className={cn(relRowBtn, 'no-underline')}>{a.action}</Link>
              </div>
            ))}
          </section>
          <section className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ty('recent')}</span>
            {audit.data?.length ? audit.data.map((e) => (
              <div key={e.id} className="flex gap-3">
                <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-seg-track text-[11px] font-semibold text-slate-strong">
                  {(e.actor.name ?? ty('system')).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                </span>
                <span className="flex min-w-0 flex-col text-[13px] leading-normal">
                  <span><b className="font-semibold">{e.actor.name ?? ty('system')}</b> <span title={e.type}>{auditPhrase(e.type)}</span></span>
                  {(e.createdAt ?? e.occurredAt) && <span className="text-slate">{f.dateTime((e.createdAt ?? e.occurredAt)!)}</span>}
                </span>
              </div>
            )) : <p className="m-0 text-[13px] text-slate">{ty('noRecent')}</p>}
            {audit.data && <Link href={`${base}/audit`} className="text-[13px] font-medium text-jade-link no-underline hover:underline">{ty('openAudit')}</Link>}
          </section>
        </div>

        <div className="grid grid-cols-3 items-start gap-5 max-xl:grid-cols-2 max-md:grid-cols-1">
          {columns.map((col, i) => (
            <div key={i} className="flex min-w-0 flex-col gap-5">
              {col.map((g) => <GroupCard key={g.group} g={g} tenant={tenant} meta={meta} />)}
            </div>
          ))}
        </div>
      </div>
    </SettingsPage>
  );
}
