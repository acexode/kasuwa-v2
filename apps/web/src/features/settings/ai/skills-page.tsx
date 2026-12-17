'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { CopyIcon, DropdownMenu, PlusIcon, cn, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useDeleteSkill, useSaveSkill, useSkills, type Skill } from '@/features/ai/api';
import { MarkdownView } from '@/features/knowledge/markdown';
import { relPrimary, relRowBtn } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { Labelled, ToggleRow, YouInput } from '../you-ui';
import { moreBtnCls, MoreGlyph } from '../ws-ui';
import { ChipEditor, Tag } from './ai-ui';

export type SkillDraft = Pick<Skill, 'name' | 'label' | 'description' | 'body' | 'isActive'> & Partial<Pick<Skill, 'allowedRoleIds' | 'allowedTeamIds'>>;
const BLANK: SkillDraft = { name: '', label: '', description: '', body: '', isActive: true, allowedRoleIds: [], allowedTeamIds: [] };
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Pure: "Collections call prep" becomes "collections-call-prep". */
export const slugify = (label: string): string => label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** Pure: the copy "Duplicate" starts from; the name is free once a built-in is copied. */
export const duplicate = (s: SkillDraft): SkillDraft => ({ ...s, name: `${s.name}-copy`, label: `${s.label} (copy)`, isActive: true });

export function changedSkillParts(a: SkillDraft, b: SkillDraft): Array<'about' | 'playbook' | 'status' | 'access'> {
  const out: Array<'about' | 'playbook' | 'status' | 'access'> = [];
  if (JSON.stringify([a.allowedRoleIds ?? [], a.allowedTeamIds ?? []]) !== JSON.stringify([b.allowedRoleIds ?? [], b.allowedTeamIds ?? []])) out.push('access');
  if (a.name !== b.name || a.label !== b.label || a.description !== b.description) out.push('about');
  if (a.body !== b.body) out.push('playbook');
  if (a.isActive !== b.isActive) out.push('status');
  return out;
}

export function SkillsPage() {
  const t = useTranslations('w20f.skills');
  const tw = useTranslations('w23d.ai.skills');
  const skills = useSkills();
  const save = useSaveSkill();
  const del = useDeleteSkill();
  const askConfirm = useConfirm();
  const roles = useQuery({ queryKey: qk(getTenant(), 'ai', 'skill-roles'), staleTime: 60_000, queryFn: async () => (await api.get<{ data: { id: string; label: string }[] }>('/roles')).data });
  const teams = useQuery({ queryKey: qk(getTenant(), 'ai', 'skill-teams'), staleTime: 60_000, queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>('/teams')).data });
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.label ?? id.slice(0, 8);
  const teamName = (id: string) => teams.data?.find((x) => x.id === id)?.name ?? id.slice(0, 8);
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<SkillDraft | null>(null);
  const list = skills.data ?? [];
  const isNew = sel === 'new';

  useEffect(() => {
    if (sel === null && list.length) setSel(list[0]!.name);
  }, [sel, list]);

  const current = list.find((s) => s.name === sel) ?? null;
  const base: SkillDraft | null = isNew ? BLANK : current;
  const d = edit ?? base;
  const dirty = !!d && !!base && !!edit && JSON.stringify(edit) !== JSON.stringify(base);
  const set = (patch: Partial<SkillDraft>) => d && setEdit({ ...d, ...patch });
  // A new skill's short name follows the label until the user types their own.
  const setLabel = (label: string) => set(isNew && (d?.name ?? '') === slugify(d?.label ?? '') ? { label, name: slugify(label) } : { label });

  const submit = () => {
    if (!d) return;
    if (!d.label.trim() || !d.body.trim()) { notify.error(t('required')); return; }
    if (!SLUG.test(d.name)) { notify.error(t('badName')); return; }
    save.mutate({ ...d, label: d.label.trim() }, { onSuccess: () => { setSel(d.name); setEdit(null); notify.success(t('saved', { name: d.label })); }, onError: (e) => notify.error(e) });
  };

  return (
    <SettingsPage
      wide
      title={t('title')}
      description={t('description')}
      actions={<button type="button" className={cn(relPrimary, '!h-9')} onClick={() => { setSel('new'); setEdit(null); }}><PlusIcon size={16} aria-hidden />{t('new')}</button>}
    >
      <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-6 max-lg:grid-cols-1">
        <div className="flex flex-col gap-2" role="list" aria-label={t('listLabel')}>
          {list.map((s) => {
            const on = s.name === sel;
            return (
              <button key={s.id} type="button" role="listitem" aria-current={on} onClick={() => { setSel(s.name); setEdit(null); }} className={cn('flex min-w-0 flex-col gap-1 rounded-menu bg-surface px-3.5 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)]')}>
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{s.label}</span>
                  {s.isSystem ? <Tag>{t('builtin')}</Tag> : <Tag tone="jade">{t('custom')}</Tag>}
                  {!s.isActive ? <Tag>{t('off')}</Tag> : null}
                </span>
                <span className="line-clamp-2 text-[13px] text-slate-strong">{s.description || t('noDescription')}</span>
                <span className="font-mono text-[12px] text-slate">{s.name}</span>
              </button>
            );
          })}
          {isNew ? <div className="rounded-menu bg-surface px-3.5 py-3 text-[14px] font-semibold shadow-[inset_0_0_0_2px_var(--k-jade)]">{d?.label || t('untitled')}</div> : null}
          {skills.isSuccess && list.length === 0 && !isNew ? <p className="m-0 text-[14px] text-slate">{t('empty')}</p> : null}
        </div>

        {d && base ? (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex items-center gap-3 pt-1">
              <span className="min-w-0 flex-1 truncate text-[24px] font-semibold tracking-[-0.02em]">{d.label || t('untitled')}</span>
              {!isNew ? (
                <>
                  <button type="button" className={cn(relRowBtn, '!border-0 !bg-transparent text-slate-strong')} onClick={() => { setSel('new'); setEdit(duplicate(d)); }}><CopyIcon size={16} aria-hidden />{t('duplicate')}</button>
                  {current && !current.isSystem ? (
                    <DropdownMenu
                      align="end"
                      trigger={<button type="button" aria-label={t('more')} className={moreBtnCls}><MoreGlyph /></button>}
                      items={[{ label: t('delete'), danger: true, onSelect: async () => { if (await askConfirm({ title: t('confirmDeleteTitle', { name: current.label }), description: t('confirmDeleteBody'), danger: true })) del.mutate(current.name, { onSuccess: () => { setSel(null); setEdit(null); notify.success(t('deleted')); }, onError: (e) => notify.error(e) }); } }]}
                    />
                  ) : null}
                </>
              ) : null}
            </div>
            <SettingsCard>
              <SettingsBlock title={t('about.title')} description={t('about.description')}>
                <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <Labelled label={t('about.label')}>{(id) => <YouInput id={id} maxLength={80} value={d.label} onChange={(e) => setLabel(e.target.value)} />}</Labelled>
                  <Labelled label={t('about.name')} hint={t('about.nameHint')} error={isNew && d.name && !SLUG.test(d.name) ? t('badName') : undefined}>{(id) => <YouInput id={id} maxLength={60} value={d.name} disabled={!isNew} onChange={(e) => set({ name: e.target.value })} />}</Labelled>
                </div>
                <Labelled label={t('about.when')}>{(id) => <YouInput id={id} value={d.description} onChange={(e) => set({ description: e.target.value })} />}</Labelled>
                <ToggleRow title={t('about.active')} hint={t('about.activeHint')} checked={d.isActive} onChange={(isActive) => set({ isActive })} />
              </SettingsBlock>
              <SettingsBlock title={t('playbook.title')} description={t('playbook.description')}>
                <div className="grid grid-cols-2 gap-4 max-xl:grid-cols-1">
                  <Textarea aria-label={t('playbook.title')} rows={14} value={d.body} onChange={(e) => set({ body: e.target.value })} className="min-h-[300px] font-mono text-[12px] leading-[1.7]" />
                  <div aria-label={t('playbook.preview')} className="min-h-[300px] min-w-0 rounded-nav bg-surface p-4 text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
                    {d.body.trim() ? <MarkdownView source={d.body} className="[&>*]:text-[14px] [&_[role=heading]]:text-[14px] [&_[role=heading]]:tracking-normal" /> : <span className="text-slate">{t('playbook.empty')}</span>}
                  </div>
                </div>
              </SettingsBlock>
              <SettingsBlock title={t('who.title')}>
                <p className="m-0 text-[13px] leading-normal text-slate">{(d.allowedRoleIds?.length ?? 0) + (d.allowedTeamIds?.length ?? 0) === 0 ? tw('everyone') : tw('limited')}</p>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium">{tw('roles')}</span>
                  <ChipEditor values={d.allowedRoleIds ?? []} onChange={(allowedRoleIds) => set({ allowedRoleIds })} options={(roles.data ?? []).map((r) => r.id)} label={roleName} addLabel={tw('addRole')} removeLabel={(v) => tw('remove', { name: roleName(v) })} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium">{tw('teams')}</span>
                  <ChipEditor values={d.allowedTeamIds ?? []} onChange={(allowedTeamIds) => set({ allowedTeamIds })} options={(teams.data ?? []).map((x) => x.id)} label={teamName} addLabel={tw('addTeam')} removeLabel={(v) => tw('remove', { name: teamName(v) })} />
                </div>
              </SettingsBlock>
            </SettingsCard>
          </div>
        ) : null}
      </div>
      <SaveBar
        dirty={dirty || (isNew && !!edit)}
        canSave={!!d && !!d.label.trim() && !!d.body.trim() && SLUG.test(d.name)}
        saving={save.isPending}
        summary={d && base ? changedSkillParts(base, d).map((p) => (p === 'access' ? tw('summaryAccess') : t(`summary.${p}`))).join(' · ') : ''}
        onDiscard={() => { setEdit(null); if (isNew) setSel(list[0]?.name ?? null); }}
        onSave={submit}
      />
    </SettingsPage>
  );
}
