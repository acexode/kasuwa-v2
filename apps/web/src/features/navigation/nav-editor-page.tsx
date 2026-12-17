'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BUSINESS_KINDS, isBusinessKind, RAIL_LIMIT, type BusinessKind } from '@kasuwa/shared/navigation-presets';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { Button, cn, Dialog, DragHandleIcon, DropdownMenu, getIcon, HomeIcon, LockIcon, GridIcon, MoreIcon, PlusIcon, Select, Skeleton, Switch } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { LoadError } from '@/shell/load-error';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { Seg } from '@/features/relay/relay-ui';
import { AsideCard, Labelled, YouInput } from '@/features/settings/you-ui';
import { SaveBar, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { ghostBtn } from '@/features/settings/layouts-portals/lp-ui';
import { useData, type Member, type Role } from '@/features/settings/security/use-s1';
import type { ApiNavNode } from './nav-model';
import { navKey, useCreateNavItem, useDeleteNavItem, useUpdateNavItem } from './use-navigation';

type Hidden = { itemId: string; roleId: string | null };
type AdminNav = { tenant: ApiNavNode[]; hidden: Hidden[] };

const EVERYONE = 'all';
const ROOT = 'root';

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Settings > Navigation: the workspace menu per role. Hiding and reordering are staged and saved together. */
export function NavEditorPage() {
  const t = useTranslations('settingsLayouts.nav');
  const confirm = useConfirm();
  // The layout picker is an action, not a stored value: remount it after each pick so it shows its placeholder again.
  const [layoutKey, setLayoutKey] = useState(0);
  const qc = useQueryClient();
  const admin = useQuery({
    queryKey: qk(getTenant(), 'navigation', 'admin'),
    queryFn: async () => (await api.get<{ data: AdminNav }>('/navigation/admin')).data,
  });
  const roles = useData<Role[]>('/roles');
  const members = useData<Member[]>('/members/admin');
  const create = useCreateNavItem();
  const update = useUpdateNavItem();
  const del = useDeleteNavItem();

  const [audience, setAudience] = useState(EVERYONE);
  const [hiddenDraft, setHiddenDraft] = useState<Record<string, string[]>>({});
  const [orderDraft, setOrderDraft] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{ mode: 'link' | 'folder' | 'rename'; node?: ApiNavNode } | null>(null);
  const [form, setForm] = useState({ label: '', url: '' });
  const [dragId, setDragId] = useState<string | null>(null);

  const base = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const h of admin.data?.hidden ?? []) (out[h.roleId ?? EVERYONE] ??= []).push(h.itemId);
    return out;
  }, [admin.data]);

  if (admin.error) return <SettingsPage title={t('title')} description={t('description')}><LoadError error={admin.error} onRetry={() => void admin.refetch()} /></SettingsPage>;
  if (!admin.data) return <SettingsPage title={t('title')} description={t('description')}><Skeleton className="h-64 w-full" /></SettingsPage>;

  const tree = admin.data.tenant;
  const roleList = roles.data ?? [];
  const hiddenFor = (key: string) => hiddenDraft[key] ?? base[key] ?? [];
  const activeRole = roleList.find((r) => r.id === audience);
  const audienceName = audience === EVERYONE ? t('everyone') : (activeRole?.label ?? '');
  const hiddenEveryone = hiddenFor(EVERYONE);
  const hiddenNow = hiddenFor(audience);
  const people = audience === EVERYONE
    ? (members.data ?? []).filter((m) => m.status === 'active').length
    : (members.data ?? []).filter((m) => m.status === 'active' && m.roleIds.includes(audience)).length;

  const ordered = (nodes: ApiNavNode[], key: string) => {
    const want = orderDraft[key];
    if (!want) return nodes;
    return [...nodes].sort((a, b) => want.indexOf(a.id) - want.indexOf(b.id));
  };

  const labelOf = (id: string) => {
    const find = (ns: ApiNavNode[]): string | undefined => { for (const n of ns) { if (n.id === id) return n.label; const c = find(n.children); if (c) return c; } return undefined; };
    return find(tree) ?? '';
  };
  const changes: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(hiddenDraft)])) {
    const was = base[key] ?? [];
    const now = hiddenFor(key);
    if (sameSet(was, now)) continue;
    const name = key === EVERYONE ? t('everyone') : (roleList.find((r) => r.id === key)?.label ?? '');
    for (const id of now.filter((x) => !was.includes(x))) changes.push(t('hiddenFor', { item: labelOf(id), role: name }));
    for (const id of was.filter((x) => !now.includes(x))) changes.push(t('shownFor', { item: labelOf(id), role: name }));
  }
  const reorders = Object.keys(orderDraft);
  const dirty = changes.length > 0 || reorders.length > 0;
  const summary = changes.length === 1 && reorders.length === 0 ? changes[0] : t('changeCount', { n: changes.length + reorders.length });

  const toggle = (id: string, on: boolean) => {
    const cur = hiddenFor(audience);
    setHiddenDraft({ ...hiddenDraft, [audience]: on ? cur.filter((x) => x !== id) : [...cur, id] });
  };

  const reorder = (siblings: ApiNavNode[], key: string, from: string, to: string) => {
    const ids = ordered(siblings, key).map((n) => n.id);
    const i = ids.indexOf(from);
    const j = ids.indexOf(to);
    if (i < 0 || j < 0 || i === j) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]!);
    setOrderDraft({ ...orderDraft, [key]: ids });
  };

  const save = async () => {
    setSaving(true);
    try {
      for (const ids of Object.values(orderDraft)) await api.put('/navigation/order', { ids });
      for (const key of Object.keys(hiddenDraft)) {
        if (sameSet(base[key] ?? [], hiddenDraft[key]!)) continue;
        await api.put('/navigation/hidden', { roleId: key === EVERYONE ? null : key, itemIds: hiddenDraft[key] });
      }
      setHiddenDraft({});
      setOrderDraft({});
      await qc.invalidateQueries({ queryKey: navKey() });
      notify.success(t('saved'));
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };

  /** Creates one menu entry per object so there is something to show, hide and reorder. */
  const seed = async (kind?: BusinessKind) => {
    if (kind && !(await confirm({ title: t('applyTitle'), description: t('applyConfirm'), confirmLabel: t('applyLabel'), danger: true }))) return;
    setSaving(true);
    try {
      await api.post('/navigation/seed', kind ? { kind, replace: true } : undefined);
      await Promise.all([qc.invalidateQueries({ queryKey: navKey() }), qc.invalidateQueries({ queryKey: qk(getTenant(), 'navigation', 'admin') })]);
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };

  const openDialog = (mode: 'link' | 'folder' | 'rename', node?: ApiNavNode) => {
    setForm({ label: node?.label ?? '', url: '' });
    setDialog({ mode, node });
  };
  const submitDialog = () => {
    const label = form.label.trim();
    if (!label || !dialog) return;
    if (dialog.mode === 'rename' && dialog.node) {
      update.mutate({ id: dialog.node.id, patch: { label } }, { onSuccess: () => setDialog(null), onError: (e) => notify.error(e) });
      return;
    }
    const url = form.url.trim();
    if (dialog.mode === 'link' && !url) return;
    create.mutate(
      dialog.mode === 'link'
        ? { type: 'LINK', label, scope: 'tenant', target: { url } }
        : { type: 'FOLDER', label, scope: 'tenant', target: {} },
      { onSuccess: () => setDialog(null), onError: (e) => notify.error(e) },
    );
  };

  const remove = async (n: ApiNavNode) => {
    if (!(await confirm({ title: t('removeTitle', { name: n.label }), description: n.children.length ? t('removeFolderHint') : undefined, danger: true, confirmLabel: t('remove') }))) return;
    del.mutate(n.id, { onError: (e) => notify.error(e) });
  };

  const noteFor = (n: ApiNavNode, off: boolean, forEveryone: boolean) => {
    if (off) return forEveryone ? t('hiddenEveryone') : t('hiddenRole');
    if (n.type === 'LINK') {
      const url = typeof n.target.url === 'string' ? n.target.url : '';
      return url ? t('opens', { url: url.replace(/^https?:\/\//, '') }) : '';
    }
    if (n.type === 'FOLDER' || n.type === 'SECTION') return t('folder');
    return '';
  };

  const renderRows = (nodes: ApiNavNode[], key: string, depth: number): ReactNode =>
    ordered(nodes, key).map((n) => {
      const everyoneOff = audience !== EVERYONE && hiddenEveryone.includes(n.id);
      const off = everyoneOff || hiddenNow.includes(n.id);
      const Icon = getIcon(n.icon);
      const note = noteFor(n, off, everyoneOff);
      return (
        <div key={n.id}>
          <div
            data-testid="nav-row"
            draggable
            onDragStart={() => setDragId(n.id)}
            onDragEnd={() => setDragId(null)}
            onDragOver={(e) => { if (dragId && nodes.some((s) => s.id === dragId)) e.preventDefault(); }}
            onDrop={() => { if (dragId) reorder(nodes, key, dragId, n.id); setDragId(null); }}
            className={cn('flex min-h-11 items-center gap-3 border-t border-divider px-3', dragId === n.id && 'opacity-50')}
            style={{ paddingLeft: 12 + depth * 28 }}
          >
            <button
              type="button"
              aria-label={t('move', { name: n.label })}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const ids = ordered(nodes, key).map((x) => x.id);
                const target = ids[ids.indexOf(n.id) + (e.key === 'ArrowUp' ? -1 : 1)];
                if (target) reorder(nodes, key, n.id, target);
              }}
              className="flex flex-none cursor-grab items-center border-0 bg-transparent p-0 text-text-disabled outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <DragHandleIcon size={14} aria-hidden />
            </button>
            <span className={cn('flex size-7 flex-none items-center justify-center rounded-[8px] bg-surface-sunken', off ? 'text-text-disabled' : 'text-slate-strong')}><Icon size={16} aria-hidden /></span>
            <span className={cn('min-w-0 flex-1 truncate text-[14px] font-medium', off && 'text-slate')}>{n.label}</span>
            {note ? <span className="text-[12px] text-slate">{note}</span> : null}
            <Switch checked={!off} disabled={everyoneOff} onCheckedChange={(on) => toggle(n.id, on)} aria-label={t('show', { name: n.label })} />
            <DropdownMenu
              align="end"
              trigger={<button type="button" aria-label={t('more', { name: n.label })} className="flex size-7 flex-none items-center justify-center rounded-[8px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={14} aria-hidden /></button>}
              items={[
                { type: 'item' as const, label: t('rename'), onSelect: () => openDialog('rename', n) },
                { type: 'item' as const, label: t('remove'), onSelect: () => void remove(n) },
              ]}
            />
          </div>
          {n.children.length ? renderRows(n.children, n.id, depth + 1) : null}
        </div>
      );
    });

  const visibleTop = ordered(tree, ROOT).filter((n) => !hiddenEveryone.includes(n.id) && !hiddenNow.includes(n.id));
  const railItems = visibleTop.filter((n) => n.type !== 'FOLDER' && n.type !== 'SECTION' && n.target.rail !== 'home').slice(0, RAIL_LIMIT);

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      wide
      tabs={
        <Seg
          label={t('audience')}
          value={audience}
          onChange={setAudience}
          size={32}
          className="self-start"
          options={[{ value: EVERYONE, label: t('everyone') }, ...roleList.map((r) => ({ value: r.id, label: r.label }))]}
        />
      }
      aside={
        <AsideCard title={audience === EVERYONE ? t('previewEveryone') : t('preview', { role: audienceName })}>
          <div className="flex gap-4">
            <div aria-hidden className="flex w-[72px] flex-none flex-col self-start rounded-[16px] bg-rail p-1">
              <RailTile icon={<HomeIcon size={18} />} label={t('home')} active />
              {railItems.map((n) => {
                const Icon = getIcon(n.icon);
                return <RailTile key={n.id} icon={<Icon size={18} />} label={n.label} />;
              })}
              <div className="min-h-6 flex-1" />
              <RailTile icon={<GridIcon size={18} />} label={t('moreRail')} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-4 text-[13px] leading-normal text-slate-strong">
              <p className="m-0">{t('previewNote1')}</p>
              <p className="m-0">{t('previewNote2')}</p>
            </div>
          </div>
        </AsideCard>
      }
    >
      <SettingsCard className="px-6 pb-2 pt-5">
        <div className="flex flex-wrap items-center gap-3 pb-3">
          <span className="flex min-w-[14rem] flex-1 flex-col gap-0.5">
            <span className="text-[16px] font-semibold">{t('sidebarFor', { name: audienceName })}</span>
            <span className="text-[13px] text-slate">{t('people', { n: people })} · {t('hint')}</span>
          </span>
          <label className="flex items-center gap-2 text-[13px] text-slate">
            <span>{t('layoutFor')}</span>
            <Select
              key={layoutKey}
              aria-label={t('layoutFor')}
              value={undefined}
              placeholder={t('layoutPick')}
              disabled={saving}
              onValueChange={(v) => { if (isBusinessKind(v)) void seed(v).finally(() => setLayoutKey((k) => k + 1)); }}
              options={BUSINESS_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
              className="w-48"
            />
          </label>
          <button type="button" className={ghostBtn} onClick={() => openDialog('link')}><PlusIcon size={16} aria-hidden />{t('addLink')}</button>
          <button type="button" className={ghostBtn} onClick={() => openDialog('folder')}><PlusIcon size={16} aria-hidden />{t('addFolder')}</button>
        </div>
        <div className="flex min-h-11 items-center gap-3 border-t border-divider px-3">
          <span className="w-3.5 flex-none" />
          <span className="flex size-7 flex-none items-center justify-center rounded-[8px] bg-surface-sunken text-slate-strong"><HomeIcon size={16} aria-hidden /></span>
          <span className="flex-1 text-[14px] font-medium">{t('home')}</span>
          <span className="text-[12px] text-slate">{t('fixed')}</span>
          <LockIcon size={14} className="text-slate" aria-hidden />
        </div>
        {tree.length ? renderRows(tree.filter((n) => n.target.rail !== 'home'), ROOT, 0) : ( // the seeded Home is the fixed Home row above
          <div className="flex flex-col items-start gap-3 border-t border-divider px-3 py-4">
            <p className="m-0 text-[13px] text-slate">{t('empty')}</p>
            <button type="button" className={ghostBtn} disabled={saving} onClick={() => void seed()}>{t('seed')}</button>
          </div>
        )}
      </SettingsCard>

      <SaveBar dirty={dirty} saving={saving} summary={summary} onSave={() => void save()} onDiscard={() => { setHiddenDraft({}); setOrderDraft({}); }} />

      <Dialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.mode === 'link' ? t('addLink') : dialog?.mode === 'folder' ? t('addFolder') : t('rename')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.isPending || update.isPending} disabled={!form.label.trim() || (dialog?.mode === 'link' && !form.url.trim())} onClick={submitDialog}>{dialog?.mode === 'rename' ? t('save') : t('add')}</Button>
          </>
        }
      >
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submitDialog(); }}>
          <Labelled label={t('label')}>{(id) => <YouInput id={id} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} autoFocus />}</Labelled>
          {dialog?.mode === 'link' ? <Labelled label={t('url')} hint={t('urlHint')}>{(id) => <YouInput id={id} value={form.url} placeholder="https://" onChange={(e) => setForm({ ...form, url: e.target.value })} />}</Labelled> : null}
        </form>
      </Dialog>
    </SettingsPage>
  );
}

/** One tile of the preview rail: icon over an 11px label. */
function RailTile({ icon, label, active }: { icon: ReactNode; label: string; active?: boolean }) {
  return (
    <span className={cn('flex flex-col items-center gap-1 rounded-[10px] px-1 py-2 text-[11px] font-medium', active ? 'bg-rail-active-bg text-white' : 'text-rail-text')}>
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </span>
  );
}
