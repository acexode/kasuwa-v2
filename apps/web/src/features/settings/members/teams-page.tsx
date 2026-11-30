'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DropdownMenu, PlusIcon, Select, Sheet, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { useAction, useData, type Member } from '../security/use-s1';
import { AsideNote, AttentionBar, Labelled, YouInput } from '../you-ui';
import { TokenChip, moreBtnCls, MoreGlyph } from '../ws-ui';

type Team = { id: string; name: string; memberCount: number; programmeId?: string | null; programmeName?: string | null; leadUserId?: string | null; userIds?: string[] };
type TeamMember = { userId: string; role: string };
type AdminMember = Member & { teamNames?: string[] };

const initialsOf = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();

/** Overlapping initials discs, then "+N" for the rest. */
function Stack({ names, extra }: { names: string[]; extra: number }) {
  return (
    <span className="flex h-7 items-center">
      {names.map((n, i) => (
        <span key={i} aria-hidden title={n} className="-ml-1.5 inline-flex size-7 flex-none items-center justify-center rounded-full bg-seg-track text-[11px] font-semibold text-slate-strong ring-2 ring-surface first:ml-0">{initialsOf(n)}</span>
      ))}
      {extra > 0 ? <span className="ml-2 text-[13px] text-slate">+{extra}</span> : null}
    </span>
  );
}

/** Members of one team: who is in it, who leads, and a picker to add someone. */
function ManageSheet({ team, members, onClose }: { team: Team; members: AdminMember[]; onClose: () => void }) {
  const t = useTranslations('w20b');
  const list = useData<TeamMember[]>(`/teams/${team.id}/members`);
  const [add, setAdd] = useState('');
  const addM = useAction((a: { userId: string; role?: 'lead' | 'member' }) => api.put(`/teams/${team.id}/members/${a.userId}`, { role: a.role }));
  const rm = useAction((userId: string) => api.delete(`/teams/${team.id}/members/${userId}`));
  const label = (uid: string) => { const m = members.find((x) => x.userId === uid); return m?.name || m?.email || uid; };
  const inTeam = new Set((list.data ?? []).map((m) => m.userId));
  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }} title={team.name} subtitle={t('teams.manageSub', { count: team.memberCount })}>
      <div className="flex flex-col gap-4">
        <Select aria-label={t('teams.addMember')} placeholder={t('teams.addMember')} value={add} options={members.filter((m) => m.status === 'active' && !inTeam.has(m.userId)).map((m) => ({ value: m.userId, label: m.name || m.email }))} onValueChange={(v) => { setAdd(''); addM.mutate({ userId: v }); }} />
        <ul className="m-0 flex list-none flex-col p-0">
          {(list.data ?? []).map((m) => (
            <li key={m.userId} className="flex items-center gap-3 border-b border-divider py-2.5 last:border-b-0">
              <span aria-hidden className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-seg-track text-[12px] font-semibold text-slate-strong">{initialsOf(label(m.userId))}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{label(m.userId)}</span>
              {m.role === 'lead'
                ? <TokenChip>{t('teams.lead')}</TokenChip>
                : <button type="button" className="text-[13px] font-medium text-jade-text hover:underline" onClick={() => addM.mutate({ userId: m.userId, role: 'lead' })}>{t('teams.makeLead')}</button>}
              <button type="button" className="text-[13px] font-medium text-slate-strong hover:underline" aria-label={t('teams.removeMember', { name: label(m.userId) })} onClick={() => rm.mutate(m.userId)}>{t('teams.remove')}</button>
            </li>
          ))}
          {list.data?.length === 0 ? <li className="py-3 text-[14px] text-slate">{t('teams.empty')}</li> : null}
        </ul>
      </div>
    </Sheet>
  );
}

export function TeamsPage() {
  const t = useTranslations('w20b');
  const confirm = useConfirm();
  const teams = useData<Team[]>('/teams');
  const members = useData<AdminMember[]>('/members/admin');
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const [assign, setAssign] = useState(false);
  const [renaming, setRenaming] = useState<Team | null>(null);
  const create = useAction(() => api.post('/teams', { name: name.trim() }), () => { setName(''); setCreating(false); });
  const rename = useAction(() => api.patch(`/teams/${renaming?.id}`, { name: name.trim() }), () => { setName(''); setRenaming(null); });
  const del = useAction((id: string) => api.delete(`/teams/${id}`));
  const addM = useAction((a: { teamId: string; userId: string }) => api.put(`/teams/${a.teamId}/members/${a.userId}`, {}));
  const all = members.data ?? [];
  const nameOf = (uid: string | null | undefined) => { const m = all.find((x) => x.userId === uid); return m ? m.name || m.email : ''; };
  const loose = all.filter((m) => m.status === 'active' && (m.teamNames ?? []).length === 0);
  const list = teams.data ?? [];
  const managed = list.find((x) => x.id === managing);

  const cardCls = 'flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]';

  return (
    <SettingsPage
      wide
      title={t('teams.title')}
      description={t('teams.description', { count: list.length })}
      actions={<button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={() => { setName(''); setCreating(true); }}><PlusIcon size={14} aria-hidden />{t('teams.new')}</button>}
    >
      {loose.length > 0 && (
        <AttentionBar icon={<WarningIcon size={16} aria-hidden />} action={<button type="button" className={relBtn} onClick={() => setAssign(true)}>{t('teams.assignThem')}</button>}>
          <strong className="font-semibold">{t('teams.looseLead', { count: loose.length })}</strong> {t('teams.looseBody')}
        </AttentionBar>
      )}

      <div className="grid grid-cols-3 gap-5 max-xl:grid-cols-2 max-md:grid-cols-1">
        {list.map((tm) => {
          const names = (tm.userIds ?? []).slice(0, 4).map((u) => nameOf(u) || '?');
          return (
            <section key={tm.id} className={cardCls} aria-label={tm.name}>
              <div className="flex items-start gap-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <h2 className="m-0 truncate text-[16px] font-semibold">{tm.name}</h2>
                  <span className="truncate text-[13px] text-slate">{tm.leadUserId ? t('teams.leadBy', { name: nameOf(tm.leadUserId) || '—' }) : t('teams.noLead')}</span>
                </div>
                <DropdownMenu
                  align="end"
                  trigger={<button type="button" aria-label={t('teams.actions', { name: tm.name })} className={moreBtnCls}><MoreGlyph /></button>}
                  items={[
                    { label: t('teams.manage'), onSelect: () => setManaging(tm.id) },
                    { label: t('teams.rename'), onSelect: () => { setName(tm.name); setRenaming(tm); } },
                    { label: t('teams.delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('teams.deleteConfirm', { name: tm.name }), danger: true })) del.mutate(tm.id); } },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Stack names={names} extra={Math.max(0, tm.memberCount - names.length)} />
                <span className="text-[13px] font-semibold tabular-nums">{t('teams.people', { count: tm.memberCount })}</span>
              </div>
              <div className="flex items-baseline justify-between gap-4 text-[14px]">
                <span className="text-slate-strong">{t('teams.worksOn')}</span>
                <span className="min-w-0 truncate text-right">{tm.programmeName || t('teams.allProgrammes')}</span>
              </div>
              <button type="button" onClick={() => setManaging(tm.id)} className={`${relBtn} w-full`}>{t('teams.manage')}</button>
            </section>
          );
        })}
        <button type="button" onClick={() => { setName(''); setCreating(true); }} className="flex min-h-[200px] flex-col items-center justify-center gap-1 rounded-card border border-dashed border-ring-control bg-transparent p-5 text-slate-strong outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-focus">
          <PlusIcon size={18} aria-hidden />
          <span className="text-[15px] font-medium text-ink">{t('teams.new')}</span>
          <span className="text-[13px] text-slate">{t('teams.newHint')}</span>
        </button>
      </div>

      <AsideNote>{t('teams.note')}</AsideNote>

      {managed ? <ManageSheet team={managed} members={all} onClose={() => setManaging(null)} /> : null}

      <Dialog open={creating || !!renaming} onOpenChange={(o) => { if (!o) { setCreating(false); setRenaming(null); } }} title={renaming ? t('teams.rename') : t('teams.new')}
        footer={<button type="button" className={relPrimary} disabled={!name.trim()} onClick={() => (renaming ? rename.mutate() : create.mutate())}>{renaming ? t('teams.save') : t('teams.create')}</button>}>
        <Labelled label={t('teams.name')}>{(id) => <YouInput id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) (renaming ? rename : create).mutate(); }} />}</Labelled>
      </Dialog>

      <Dialog open={assign} onOpenChange={setAssign} title={t('teams.assignTitle')} description={t('teams.assignHelp')}>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {loose.map((m) => (
            <li key={m.id} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{m.name || m.email}</span>
              <Select className="!w-48" aria-label={t('teams.teamFor', { name: m.name || m.email })} placeholder={t('teams.pickTeam')} value="" options={list.map((x) => ({ value: x.id, label: x.name }))} onValueChange={(v) => addM.mutate({ teamId: v, userId: m.userId })} />
            </li>
          ))}
          {loose.length === 0 ? <li className="text-[14px] text-slate">{t('teams.allAssigned')}</li> : null}
        </ul>
      </Dialog>
    </SettingsPage>
  );
}
