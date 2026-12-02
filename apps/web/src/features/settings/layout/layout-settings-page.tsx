'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { cn, CloseIcon, DropdownMenu, MoreIcon, PlusIcon, PreviewIcon, SearchSmallIcon, Select, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { FieldMetadata, ObjectMetadata } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { Seg } from '@/features/relay/relay-ui';
import { toInput, type Layout, type LayoutTab, type LayoutWidget, type WidgetType } from '@/features/layouts/types';
import { SaveBar, SettingsPage } from '../chrome';
import { useAction, useData, type Role } from '../security/use-s1';
import { AsideCard, selectCls } from '../you-ui';
import { capsLabel, ghostBtn, outlineBtn } from '../layouts-portals/lp-ui';

const ADDABLE: WidgetType[] = ['FIELDS', 'TIMELINE', 'TASKS', 'NOTES', 'FILES', 'EMAILS', 'CALENDAR', 'RELATED_TABLE'];
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const newId = () => `new-${Math.random().toString(36).slice(2, 10)}`;
const explicitFields = (w: LayoutWidget) => (Array.isArray(w.config.fields) ? (w.config.fields as string[]) : null);

/** Settings > Page layouts: which fields and sections appear on each record page, by role. */
export function LayoutSettingsPage() {
  const t = useTranslations('settingsLayouts.layouts');
  const confirm = useConfirm();
  const { tenant } = useParams<{ tenant: string }>();
  const objects = useData<ObjectMetadata[]>('/metadata/objects');
  const roles = useData<Role[]>('/roles');
  const objList = useMemo(() => (objects.data ?? []).filter((o) => o.isActive && (!o.isSystem || !!o.labelIdentifierField)), [objects.data]);
  const [objectId, setObjectId] = useState('');
  const object = objList.find((o) => o.id === objectId) ?? objList.find((o) => o.apiName === 'opportunity') ?? objList[0];
  const fieldsQ = useData<FieldMetadata[]>(`/metadata/objects/${object?.id}/fields`, !!object);
  const layoutsQ = useData<Layout[]>(`/layouts?type=RECORD_PAGE&objectId=${object?.id}`, !!object);
  const sample = useData<{ id: string }[]>(`/records/${object?.apiName}?limit=1`, !!object);
  const layouts = layoutsQ.data ?? [];
  const [layoutId, setLayoutId] = useState('');
  const current = layouts.find((l) => l.id === layoutId) ?? layouts.find((l) => l.isDefault) ?? layouts[0];
  const [draft, setDraft] = useState<Layout | null>(null);
  const [tabId, setTabId] = useState('');
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop');
  const [find, setFind] = useState('');
  const [newTab, setNewTab] = useState<string | null>(null);
  const [dragField, setDragField] = useState<string | null>(null);

  // A different layout (or fresh data after a save) resets the draft.
  const currentJson = current ? JSON.stringify(current) : '';
  useEffect(() => { setDraft(current ? clone(current) : null); }, [currentJson]);
  const dirty = !!draft && !!current && JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(current));

  const save = useAction(async () => {
    if (!draft) return;
    const body = toInput(draft);
    // Default layouts are shared: saving one forks a copy so other roles keep theirs.
    const saved = draft.isDefault
      ? await api.post<{ data: Layout }>('/layouts', { ...body, name: t('customName', { name: draft.name }) })
      : await api.put<{ data: Layout }>(`/layouts/${draft.id}`, body);
    setLayoutId(saved.data.id);
    notify.success(t('saved'));
  });
  const remove = useAction(async (id: string) => { await api.delete(`/layouts/${id}`); setLayoutId(''); });
  const seed = useAction(() => api.post('/layouts/seed'));

  // System bookkeeping fields (created by, updated at...) are not something a layout places.
  const fields = (fieldsQ.data ?? []).filter((f) => f.isActive && f.apiName !== 'id' && (!f.isSystem || f.apiName === object?.labelIdentifierField)).sort((a, b) => a.position - b.position);
  const byApi = new Map(fields.map((f) => [f.apiName, f]));
  const tabs = draft?.tabs ?? [];
  const tab = tabs.find((x) => x.id === tabId) ?? tabs[0];

  const patchTab = (id: string, fn: (t: LayoutTab) => LayoutTab) => draft && setDraft({ ...draft, tabs: draft.tabs.map((x) => (x.id === id ? fn(x) : x)) });
  const patchWidget = (w: LayoutWidget, fn: (w: LayoutWidget) => LayoutWidget) => tab && patchTab(tab.id, (x) => ({ ...x, widgets: x.widgets.map((y) => (y.id === w.id ? fn(y) : y)) }));

  const fieldWidgets = tabs.flatMap((x) => x.widgets).filter((w) => w.type === 'FIELDS');
  const showsAll = fieldWidgets.some((w) => !explicitFields(w));
  const placed = new Set(fieldWidgets.flatMap((w) => explicitFields(w) ?? []));
  const unplaced = showsAll ? [] : fields.filter((f) => !placed.has(f.apiName) && f.label.toLowerCase().includes(find.trim().toLowerCase()));

  const allNames = () => fields.map((f) => f.apiName);
  const addField = (w: LayoutWidget, name: string) => patchWidget(w, (x) => {
    const cur = explicitFields(x) ?? allNames();
    return cur.includes(name) ? x : { ...x, config: { ...x.config, fields: [...cur, name] } };
  });
  const removeField = (w: LayoutWidget, name: string) => patchWidget(w, (x) => ({ ...x, config: { ...x.config, fields: (explicitFields(x) ?? allNames()).filter((a) => a !== name) } }));
  const addSection = (type: WidgetType) => {
    if (!tab) return;
    const widget: LayoutWidget = { id: newId(), type, title: t(`widget.${type}`), config: type === 'FIELDS' ? { fields: [] } : {}, grid: { x: 0, y: 0, w: 12, h: type === 'FIELDS' ? 6 : 10 }, position: tab.widgets.length };
    patchTab(tab.id, (x) => ({ ...x, widgets: [...x.widgets, widget] }));
  };
  const addTab = () => {
    const title = (newTab ?? '').trim();
    setNewTab(null);
    if (!title || !draft) return;
    const id = newId();
    setDraft({ ...draft, tabs: [...draft.tabs, { id, title, icon: null, layoutMode: 'vertical', position: draft.tabs.length, widgets: [] }] });
    setTabId(id);
  };

  const roleList = roles.data ?? [];
  const assigned = draft ? roleList.filter((r) => draft.roleIds.includes(r.id)) : [];
  const unassigned = roleList.filter((r) => !draft?.roleIds.includes(r.id));
  const roleCount = (l: Layout) => (l.roleIds.length ? t('nRoles', { n: l.roleIds.length }) : t('everyone'));
  const sampleId = sample.data?.[0]?.id;
  const phone = device === 'phone';

  const chip = (w: LayoutWidget, name: string) => {
    const f = byApi.get(name);
    if (!f) return null;
    return (
      <span key={name} className="group flex h-9 min-w-0 items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
        <span className="min-w-0 flex-1 truncate">{f.label}</span>
        {!f.isNullable ? <span aria-label={t('required')} className="text-status-critical-text">*</span> : null}
        <button type="button" aria-label={t('removeField', { name: f.label })} onClick={() => removeField(w, name)} className="flex border-0 bg-transparent p-0 text-slate opacity-0 outline-none focus-visible:ring-2 focus-visible:ring-focus group-hover:opacity-100 focus-visible:opacity-100"><CloseIcon size={12} aria-hidden /></button>
      </span>
    );
  };

  const section = (w: LayoutWidget) => {
    const list = w.type === 'FIELDS' ? (explicitFields(w) ?? allNames()) : [];
    return (
      <section
        key={w.id}
        aria-label={w.title}
        onDragOver={(e) => { if (dragField && w.type === 'FIELDS') e.preventDefault(); }}
        onDrop={() => { if (dragField && w.type === 'FIELDS') addField(w, dragField); setDragField(null); }}
        className="flex min-w-0 flex-col gap-2 rounded-[12px] bg-surface-sunken p-3"
      >
        <div className="flex items-center gap-2 px-1">
          <span className={cn(capsLabel, 'flex-1 truncate')}>{w.title}</span>
          <DropdownMenu
            align="end"
            trigger={<button type="button" aria-label={t('sectionMenu', { name: w.title })} className="flex size-6 items-center justify-center rounded-[6px] border-0 bg-transparent text-slate outline-none hover:bg-divider focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={14} aria-hidden /></button>}
            items={[{ type: 'item' as const, label: t('removeSection'), onSelect: () => tab && patchTab(tab.id, (x) => ({ ...x, widgets: x.widgets.filter((y) => y.id !== w.id) })) }]}
          />
        </div>
        {w.type === 'FIELDS' ? (
          list.length
            ? <div className={cn('grid gap-2', phone ? 'grid-cols-1' : 'grid-cols-2')}>{list.map((a) => chip(w, a))}</div>
            : <p className="m-0 rounded-[8px] border border-dashed border-ring-control px-3 py-3 text-[13px] text-slate">{t('dropHere')}</p>
        ) : (
          <div className="flex h-9 items-center rounded-[8px] bg-surface px-3 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{t(`widget.${w.type}`)}</div>
        )}
      </section>
    );
  };

  return (
    <SettingsPage
      title={t('title')}
      description={t('description')}
      wide
      aside={
        <>
          <AsideCard title={t('notOnLayout')}>
            <label className="flex h-9 items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px] text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
              <SearchSmallIcon size={14} aria-hidden />
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('findField')} aria-label={t('findField')} className="min-w-0 flex-1 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
            </label>
            {unplaced.map((f) => (
              <button
                key={f.id}
                type="button"
                draggable
                aria-label={t('addField', { name: f.label })}
                onDragStart={() => setDragField(f.apiName)}
                onDragEnd={() => setDragField(null)}
                onClick={() => { const w = tab?.widgets.find((x) => x.type === 'FIELDS' && explicitFields(x)); if (w) addField(w, f.apiName); else notify.info(t('noFieldSection')); }}
                className="flex h-9 cursor-grab items-center rounded-[8px] border-0 bg-surface px-3 text-left text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"
              >{f.label}</button>
            ))}
            <p className="m-0 text-[12px] leading-snug text-slate">{showsAll ? t('allShown') : unplaced.length ? t('dragHint') : t('nothingLeft')}</p>
          </AsideCard>
          <AsideCard title={t('whoUses')}>
            <div className="flex flex-wrap gap-2">
              {assigned.map((r) => (
                <span key={r.id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-divider pl-3 pr-2 text-[13px] font-medium text-slate-strong">
                  {r.label}
                  <button type="button" aria-label={t('removeRole', { name: r.label })} onClick={() => draft && setDraft({ ...draft, roleIds: draft.roleIds.filter((x) => x !== r.id) })} className="flex border-0 bg-transparent p-0 text-slate outline-none focus-visible:ring-2 focus-visible:ring-focus hover:text-ink"><CloseIcon size={11} aria-hidden /></button>
                </span>
              ))}
              {unassigned.length ? (
                <DropdownMenu
                  trigger={<button type="button" className="inline-flex h-7 items-center gap-1 rounded-full border border-ring-control bg-surface px-3 text-[13px] text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={12} aria-hidden />{t('role')}</button>}
                  items={unassigned.map((r) => ({ type: 'item' as const, label: r.label, onSelect: () => draft && setDraft({ ...draft, roleIds: [...draft.roleIds, r.id] }) }))}
                />
              ) : null}
            </div>
            <p className="m-0 text-[12px] leading-snug text-slate">{assigned.length ? t('otherRolesUse') : t('everyoneUses')}</p>
            {current && !current.isDefault ? (
              <button type="button" className={cn(outlineBtn, 'self-start')} onClick={async () => { if (await confirm({ title: t('deleteTitle', { name: current.name }), danger: true, confirmLabel: t('delete') })) remove.mutate(current.id); }}>{t('delete')}</button>
            ) : null}
          </AsideCard>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <Select className={cn(selectCls, 'w-[140px]')} aria-label={t('object')} value={object?.id ?? ''} options={objList.map((o) => ({ value: o.id, label: o.labelPlural }))} onValueChange={(v) => { setObjectId(v); setLayoutId(''); setTabId(''); }} />
        <Select className={cn(selectCls, 'w-[220px]')} aria-label={t('layout')} value={current?.id ?? ''} options={layouts.map((l) => ({ value: l.id, label: `${l.name} · ${roleCount(l)}` }))} onValueChange={(v) => { setLayoutId(v); setTabId(''); }} disabled={!layouts.length} />
        <Seg label={t('device')} value={device} onChange={setDevice} size={28} options={[{ value: 'desktop', label: t('desktop') }, { value: 'phone', label: t('phone') }]} />
        <span className="flex-1" />
        {sampleId && object ? (
          <Link className={cn(ghostBtn, 'no-underline')} href={`/${tenant}/objects/${object.apiName}/${sampleId}`}><PreviewIcon size={16} aria-hidden />{t('preview', { name: object.labelSingular.toLowerCase() })}</Link>
        ) : null}
      </div>
      {!object || layoutsQ.isPending ? <Skeleton className="h-64 w-full" /> : !draft ? (
        <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
          <p className="m-0 text-[14px] text-slate">{t('noLayouts')}</p>
          <button type="button" className={outlineBtn} disabled={seed.isPending} onClick={() => seed.mutate()}>{t('createDefault')}</button>
        </div>
      ) : (
        <div className="min-w-0 rounded-card bg-surface p-4 shadow-[0_0_0_1px_var(--k-ring)]">
          <div className={cn('grid gap-4', phone ? 'mx-auto max-w-[390px] grid-cols-1' : 'grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] max-md:grid-cols-1')}>
            <div className="flex min-w-0 flex-col gap-3">
              {tab ? (tab.widgets.length ? tab.widgets.map(section) : <p className="m-0 text-[13px] text-slate">{t('emptyTab')}</p>) : null}
              {tab ? (
                <DropdownMenu
                  trigger={<button type="button" className="flex h-11 w-full items-center justify-center gap-2 rounded-[12px] border border-ring-control bg-surface text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><PlusIcon size={14} aria-hidden />{t('addSection')}</button>}
                  items={ADDABLE.map((type) => ({ type: 'item' as const, label: t(`widget.${type}`), onSelect: () => addSection(type) }))}
                />
              ) : null}
            </div>
            <section aria-label={t('tabs')} className="flex min-w-0 flex-col gap-2 self-start rounded-[12px] bg-surface-sunken p-3">
              <span className={cn(capsLabel, 'px-1')}>{t('tabs')}</span>
              {tabs.map((x) => (
                <div key={x.id} className={cn('flex h-9 items-center gap-2 rounded-[8px] bg-surface px-3 text-[13px]', x.id === tab?.id ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}>
                  <button type="button" aria-pressed={x.id === tab?.id} onClick={() => setTabId(x.id)} className="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus">{x.title}</button>
                  {tabs.length > 1 ? <button type="button" aria-label={t('removeTab', { name: x.title })} onClick={() => draft && setDraft({ ...draft, tabs: draft.tabs.filter((y) => y.id !== x.id) })} className="flex border-0 bg-transparent p-0 text-slate outline-none focus-visible:ring-2 focus-visible:ring-focus hover:text-ink"><CloseIcon size={12} aria-hidden /></button> : null}
                </div>
              ))}
              {newTab === null ? (
                <button type="button" className={cn(ghostBtn, 'self-start')} onClick={() => setNewTab('')}><PlusIcon size={14} aria-hidden />{t('addTab')}</button>
              ) : (
                <input autoFocus value={newTab} onChange={(e) => setNewTab(e.target.value)} onBlur={addTab} onKeyDown={(e) => { if (e.key === 'Enter') addTab(); if (e.key === 'Escape') setNewTab(null); }} placeholder={t('tabName')} aria-label={t('tabName')} className="h-9 rounded-[8px] bg-surface px-3 text-[13px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus:shadow-[inset_0_0_0_2px_var(--k-focus)]" />
              )}
            </section>
          </div>
        </div>
      )}
      <SaveBar dirty={dirty} saving={save.isPending} summary={draft && current ? t('summary', { name: draft.name }) : undefined} onSave={() => save.mutate()} onDiscard={() => current && setDraft(clone(current))} />
    </SettingsPage>
  );
}
