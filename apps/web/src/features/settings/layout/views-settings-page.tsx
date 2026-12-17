'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { BoardIcon, Button, cn, CalendarIcon, Dialog, DropdownMenu, ListIcon, MoreIcon, MultiSelect, Skeleton, TableIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { FilterChip, Initials, Pill, SearchBox, Surface } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { useAction, useData, type Role } from '../security/use-s1';
import { AsideNote, Labelled, YouInput } from '../you-ui';

type SharedWith = { roles: string[]; teams: string[]; programmes: string[] };
type OverviewView = {
  id: string; name: string; type: string; objectApiName: string; objectLabel: string; ownerName: string | null;
  sharedWith: SharedWith; filter: Record<string, unknown>; sorts: { field: string; dir: 'asc' | 'desc' }[]; updatedAt: string;
};
type Overview = { views: OverviewView[]; personalCount: number };
type Team = { id: string; name: string };

// A phone keeps the name and the menu; the rest folds into one line under the name.
const COLS = 'grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,2.4fr)_40px] max-sm:grid-cols-[minmax(0,1fr)_40px]';
const TYPE_ICON: Record<string, typeof TableIcon> = { TABLE: TableIcon, KANBAN: BoardIcon, CALENDAR: CalendarIcon, LIST: ListIcon };
const OPS: Record<string, string> = { eq: 'is', neq: 'is not', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: 'contains', notContains: 'does not contain', startsWith: 'starts with', in: 'is one of', nin: 'is not one of', isEmpty: 'is empty', isNotEmpty: 'is set', between: 'between' };

const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** One line describing a view's filter in plain words ("Stage is Open · Amount > 5000"). Unknown shapes fall back to a count. */
export function summariseFilter(filter: Record<string, unknown>, sorts: { field: string; dir: string }[], t: { everything: string; relative: (v: string) => string; sorted: (f: string) => string }): string {
  const parts: string[] = [];
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 4) return;
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if ((key === 'and' || key === 'or') && Array.isArray(val)) { val.forEach((v) => walk(v, depth + 1)); continue; }
      if (key === 'not') { walk(val, depth + 1); continue; }
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      for (const [op, arg] of Object.entries(val as Record<string, unknown>)) {
        if (op === 'relative' && arg && typeof arg === 'object') {
          const r = arg as { direction?: string; unit?: string; amount?: number };
          parts.push(`${words(key)} ${t.relative(`${r.direction ?? ''} ${r.amount ?? ''} ${r.unit ?? ''}`.replace(/\s+/g, ' ').trim())}`);
        } else if (OPS[op]) {
          const v = Array.isArray(arg) ? arg.join(', ') : arg === undefined || arg === null || typeof arg === 'object' ? '' : String(arg);
          parts.push(`${words(key)} ${OPS[op]}${v ? ` ${v}` : ''}`);
        }
      }
    }
  };
  walk(filter, 0);
  const text = parts.length ? parts.slice(0, 3).join(' · ') + (parts.length > 3 ? ` · +${parts.length - 3}` : '') : t.everything;
  return sorts[0] ? `${text} · ${t.sorted(words(sorts[0].field))}` : text;
}

/** Settings > Saved views: every shared view in the workspace, with who it is shared with and a menu to rename, re-share or remove it. */
export function ViewsSettingsPage() {
  const t = useTranslations('settingsLayouts.views');
  const confirm = useConfirm();
  const { tenant } = useParams<{ tenant: string }>();
  const q = useData<Overview>('/views/overview');
  const roles = useData<Role[]>('/roles');
  const teams = useData<Team[]>('/teams');
  const [search, setSearch] = useState('');
  const [object, setObject] = useState('');
  const [shared, setShared] = useState('');
  const [stale, setStale] = useState('');
  const [dialog, setDialog] = useState<{ kind: 'rename' | 'share'; view: OverviewView } | null>(null);
  const [name, setName] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);

  const roleName = new Map((roles.data ?? []).map((r) => [r.id, r.label]));
  const teamName = new Map((teams.data ?? []).map((x) => [x.id, x.name]));
  const audience = (v: OverviewView) => {
    const s = v.sharedWith;
    const names = [...s.roles.map((r) => roleName.get(r)), ...s.teams.map((x) => teamName.get(x))].filter((x): x is string => !!x);
    return s.programmes.length + s.roles.length + s.teams.length === 0 ? [] : names.length ? names : [t('someone')];
  };

  const all = q.data?.views ?? [];
  const objects = [...new Map(all.map((v) => [v.objectApiName, v.objectLabel])).entries()].map(([value, label]) => ({ value, label }));
  const sharedOptions = [{ value: 'everyone', label: t('everyone') }, ...(roles.data ?? []).map((r) => ({ value: r.id, label: r.label })), ...(teams.data ?? []).map((x) => ({ value: x.id, label: x.name }))];
  const cutoff = stale ? Date.now() - Number(stale) * 86_400_000 : 0;
  const rows = all.filter((v) =>
    (!search.trim() || v.name.toLowerCase().includes(search.trim().toLowerCase()))
    && (!object || v.objectApiName === object)
    && (!shared || (shared === 'everyone' ? audience(v).length === 0 : v.sharedWith.roles.includes(shared) || v.sharedWith.teams.includes(shared)))
    && (!cutoff || new Date(v.updatedAt).getTime() < cutoff));

  const patch = useAction(async (a: { view: OverviewView; name?: string; roles?: string[] }) => {
    const cur = (await api.get<{ data: Record<string, unknown> & { sharedWith: SharedWith } }>(`/views/${a.view.id}`)).data;
    await api.patch(`/views/${a.view.id}`, {
      name: a.name ?? cur.name, type: cur.type, icon: cur.icon ?? null, visibility: cur.visibility,
      sharedWith: a.roles ? { ...cur.sharedWith, roles: a.roles, teams: [], programmes: [] } : cur.sharedWith,
      filter: cur.filter, sorts: cur.sorts, groupBy: cur.groupBy, settings: cur.settings,
    });
  }, () => setDialog(null));
  const remove = useAction((id: string) => api.delete(`/views/${id}`));

  const open = (kind: 'rename' | 'share', view: OverviewView) => { setName(view.name); setRoleIds(view.sharedWith.roles); setDialog({ kind, view }); };
  const total = all.length;
  const filterText = { everything: t('everything'), relative: (v: string) => t('relative', { v }), sorted: (f: string) => t('sortedBy', { f }) };

  return (
    <SettingsPage title={t('title')} description={t('description')} wide>
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('find')} className="!w-[264px]" />
        <FilterChip label={t('object')} idle={t('object')} value={object} options={objects} onChange={setObject} anyLabel={t('anyObject')} />
        <FilterChip label={t('sharedWith')} idle={t('sharedWith')} value={shared} options={sharedOptions} onChange={setShared} anyLabel={t('anyone')} />
        <FilterChip label={t('stale')} idle={t('stale')} prefix={false} value={stale} options={[{ value: '30', label: t('notChanged', { n: 30 }) }, { value: '90', label: t('notChanged', { n: 90 }) }, { value: '180', label: t('notChanged', { n: 180 }) }]} onChange={setStale} anyLabel={t('anyAge')} />
      </div>

      <Surface>
        <div role="table" aria-label={t('title')}>
          <div role="row" className={cn('grid h-[37px] items-center gap-3 border-b border-ring bg-surface-sunken px-4 text-[12px] font-medium tracking-[0.06em] text-slate uppercase max-sm:hidden', COLS)}>
            <span>{t('col.view')}</span><span>{t('col.object')}</span><span>{t('col.type')}</span><span>{t('col.sharedWith')}</span><span>{t('col.shows')}</span><span />
          </div>
          {q.isPending ? <div className="p-4"><Skeleton className="h-24 w-full" /></div> : null}
          {q.error ? <p role="alert" className="m-0 p-4 text-[13px] text-status-critical-text">{t('forbidden')}</p> : null}
          {rows.map((v) => {
            const Icon = TYPE_ICON[v.type] ?? TableIcon;
            const who = audience(v);
            return (
              <div key={v.id} role="row" className={cn('grid min-h-[57px] items-center gap-3 border-b border-divider px-4 text-[14px] max-sm:py-3', COLS)}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <Initials name={v.ownerName ?? v.name} />
                  <span className="flex min-w-0 flex-col">
                    <Link href={`/${tenant}/objects/${v.objectApiName}?view=${v.id}`} className="min-w-0 truncate font-semibold text-ink no-underline hover:underline">{v.name}</Link>
                    <span className="truncate text-[12px] text-slate sm:hidden">{v.objectLabel} · {t(`type.${v.type}`)} · {who.length ? who.join(', ') : t('everyone')}</span>
                  </span>
                </span>
                <span className="truncate text-slate-strong max-sm:hidden">{v.objectLabel}</span>
                <span className="inline-flex h-6 w-fit items-center gap-1 rounded-tag bg-divider px-2 text-[12px] font-medium text-slate-strong max-sm:hidden"><Icon size={12} aria-hidden />{t(`type.${v.type}`)}</span>
                <span className="flex min-w-0 flex-wrap gap-1 max-sm:hidden">
                  {who.length ? who.map((n) => <Pill key={n} tone="neutral">{n}</Pill>) : <Pill tone="jade">{t('everyone')}</Pill>}
                </span>
                <span className="truncate text-slate-strong max-sm:hidden">{summariseFilter(v.filter, v.sorts, filterText)}</span>
                <DropdownMenu
                  align="end"
                  trigger={<button type="button" aria-label={t('menu', { name: v.name })} className="flex size-8 items-center justify-center rounded-[8px] border-0 bg-transparent text-slate outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
                  items={[
                    { type: 'item' as const, label: t('rename'), onSelect: () => open('rename', v) },
                    { type: 'item' as const, label: t('reshare'), onSelect: () => open('share', v) },
                    { type: 'item' as const, label: t('removeForAll'), onSelect: async () => { if (await confirm({ title: t('removeTitle', { name: v.name }), description: t('removeHint'), danger: true, confirmLabel: t('remove') })) remove.mutate(v.id); } },
                  ]}
                />
              </div>
            );
          })}
          {!q.isPending && !q.error && rows.length === 0 ? <p className="m-0 p-4 text-[13px] text-slate">{total ? t('noMatch') : t('none')}</p> : null}
        </div>
        <p className="m-0 px-4 py-3 text-[13px] text-slate">{t('footer', { shown: rows.length, total, personal: q.data?.personalCount ?? 0 })}</p>
      </Surface>

      <AsideNote>{t('note')}</AsideNote>

      <Dialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.kind === 'rename' ? t('rename') : t('reshare')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={patch.isPending} disabled={dialog?.kind === 'rename' && !name.trim()} onClick={() => dialog && patch.mutate(dialog.kind === 'rename' ? { view: dialog.view, name: name.trim() } : { view: dialog.view, roles: roleIds })}>{t('save')}</Button>
          </>
        }
      >
        {dialog?.kind === 'rename' ? (
          <Labelled label={t('name')}>{(id) => <YouInput id={id} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />}</Labelled>
        ) : (
          <Labelled label={t('sharedWith')} hint={roleIds.length ? undefined : t('everyoneHint')}>
            {(id) => <MultiSelect id={id} value={roleIds} onValueChange={setRoleIds} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.label }))} placeholder={t('rolesPlaceholder')} />}
          </Labelled>
        )}
      </Dialog>
    </SettingsPage>
  );
}
