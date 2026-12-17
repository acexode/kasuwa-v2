'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Button, DropdownMenu, EmptyState, PlusIcon, Select, Sheet, SkeletonRows } from '@kasuwa/ui';
import { useConfirm, usePrompt } from '@/shell/confirm';
import { BodyRow, HeadRow, Initials, Surface, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { useSettingsFlags } from '../nav/use-flags';
import { AsideNote, Labelled, YouInput, selectCls } from '../you-ui';
import { TokenChip, moreBtnCls, MoreGlyph } from '../ws-ui';
import { useProgrammeActions, useProgrammes, type DirectoryPerson, type ProgrammeMember } from './use-security-admin';

const COLS = 'minmax(0,1.4fr) minmax(0,1.6fr) 40px';

function MemberSheet({ programmeId, programmeName, people, editing, open, onOpenChange }: { programmeId: string; programmeName: string; people: DirectoryPerson[]; editing: ProgrammeMember | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24a.prog');
  const { setMember } = useProgrammeActions();
  const [userId, setUserId] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  useEffect(() => { if (open) { setUserId(editing?.userId ?? ''); setSkills(editing?.skills ?? []); setDraft(''); } }, [open, editing]);
  const addSkill = () => {
    const v = draft.trim().toLowerCase();
    if (v && !skills.includes(v) && skills.length < 50) setSkills([...skills, v]);
    setDraft('');
  };
  const who = people.find((p) => p.userId === (editing?.userId ?? userId));
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={editing ? t('editTitle', { name: who?.name ?? '' }) : t('addTitle')} subtitle={t('sheetSub', { programme: programmeName })} closeLabel={t('close')} className="!max-w-[480px]"
      footer={
        <div className="flex justify-end gap-2 px-6 py-4">
          <button type="button" className="inline-flex h-9 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong hover:bg-seg-track" onClick={() => onOpenChange(false)}>{t('cancel')}</button>
          <Button variant="primary" disabled={!userId} loading={setMember.isPending} onClick={() => setMember.mutate({ programmeId, userId, skills }, { onSuccess: () => onOpenChange(false) })}>{editing ? t('save') : t('add')}</Button>
        </div>
      }>
      <div className="flex flex-col gap-5 p-6">
        {editing ? (
          <div className="flex items-center gap-3"><Initials name={who?.name ?? ''} /><div className="flex flex-col"><span className="text-[14px] font-semibold">{who?.name}</span><span className="text-[12px] text-slate">{who?.email}</span></div></div>
        ) : (
          <Labelled label={t('person')}>{(id) => <Select id={id} className={selectCls} value={userId} placeholder={t('pickPerson')} options={people.map((p) => ({ value: p.userId, label: `${p.name} · ${p.email}` }))} onValueChange={setUserId} />}</Labelled>
        )}
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{t('skills')}</span>
          <div className="flex flex-wrap items-center gap-2">
            {skills.map((s) => <TokenChip key={s} onRemove={() => setSkills(skills.filter((x) => x !== s))} removeLabel={t('removeSkill', { skill: s })}>{s}</TokenChip>)}
          </div>
          <div className="flex items-center gap-2">
            <YouInput aria-label={t('skills')} placeholder={t('skillPlaceholder')} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addSkill(); } }} />
            <Button disabled={!draft.trim()} onClick={addSkill}>{t('addSkill')}</Button>
          </div>
          <span className="text-[12px] text-slate">{t('skillsHint')}</span>
        </div>
      </div>
    </Sheet>
  );
}

/** Programme members: who works on each client programme, and the skills calls and tickets are routed by. Follows the Teams page. */
export function ProgrammeMembersPage() {
  const t = useTranslations('w24a.prog');
  const confirm = useConfirm();
  const prompt = usePrompt();
  const q = useProgrammes();
  const { removeMember, createProgramme } = useProgrammeActions();
  const flags = useSettingsFlags();
  const editable = flags === null || flags.has('WORKSPACE_MEMBERS');
  const canAddClient = flags === null || flags.has('WORKSPACE');
  const addClient = async () => {
    const name = await prompt({ title: t('addClientTitle'), description: t('addClientHint'), label: t('clientName'), placeholder: t('clientPlaceholder'), confirmLabel: t('addClient') });
    if (name) createProgramme.mutate(name, { onSuccess: (p) => setProgrammeId(p.id) });
  };
  const [programmeId, setProgrammeId] = useState('');
  const [sheet, setSheet] = useState<{ editing: ProgrammeMember | null } | null>(null);
  useEffect(() => { if (!programmeId && q.data?.programmes[0]) setProgrammeId(q.data.programmes[0].id); }, [programmeId, q.data]);
  const programme = q.data?.programmes.find((p) => p.id === programmeId);
  const members = q.data?.members[programmeId] ?? [];
  const directory = q.data?.directory ?? [];
  const person = (userId: string) => directory.find((p) => p.userId === userId);
  const free = directory.filter((p) => !members.some((m) => m.userId === p.userId));

  return (
    <SettingsPage wide title={t('title')} description={t('subtitle')}
      actions={(
        <div className="flex items-center gap-2">
          {canAddClient ? <Button variant="secondary" loading={createProgramme.isPending} onClick={() => void addClient()}><PlusIcon size={16} aria-hidden />{t('addClient')}</Button> : null}
          {editable && programme ? <button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={() => setSheet({ editing: null })}><PlusIcon size={16} aria-hidden />{t('add')}</button> : null}
        </div>
      )}>
      {!editable ? <Banner tone="info">{t('readOnly')}</Banner> : null}
      <div className="flex flex-wrap items-end gap-4">
        <Labelled label={t('programme')} className="w-72 max-sm:w-full">
          {(id) => <Select id={id} className={selectCls} value={programmeId} disabled={!q.data} options={(q.data?.programmes ?? []).map((p) => ({ value: p.id, label: p.name }))} onValueChange={setProgrammeId} />}
        </Labelled>
        {programme ? <span className="pb-2.5 text-[13px] text-slate">{t('count', { count: members.length })}</span> : null}
      </div>
      <Surface>
        {q.isPending ? <div className="p-4"><SkeletonRows count={4} /></div> : members.length === 0 ? (
          <EmptyState title={t('emptyTitle')} description={t('emptyHint')} action={editable && programme ? <Button variant="primary" leftIcon={<PlusIcon size={14} />} onClick={() => setSheet({ editing: null })}>{t('add')}</Button> : undefined} />
        ) : (
          <div className="overflow-x-auto"><div className="min-w-[560px]">
            <HeadRow cols={COLS}><span>{t('colMember')}</span><span>{t('colSkills')}</span><span /></HeadRow>
            {members.map((m) => {
              const p = person(m.userId);
              return (
                <BodyRow key={m.userId} cols={COLS} min={56}>
                  <span className="flex min-w-0 items-center gap-3">
                    <Initials name={p?.name ?? m.userId} />
                    <span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-semibold">{p?.name ?? m.userId}</span><span className="truncate text-[12px] text-slate">{p?.email}</span></span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {m.skills.length ? m.skills.map((s) => <TokenChip key={s}>{s}</TokenChip>) : <span className="text-[13px] text-slate">{t('noSkills')}</span>}
                  </span>
                  {editable ? (
                    <DropdownMenu align="end" trigger={<button type="button" aria-label={t('rowMenu', { name: p?.name ?? '' })} className={moreBtnCls}><MoreGlyph /></button>}
                      items={[
                        { label: t('editSkills'), onSelect: () => setSheet({ editing: m }) },
                        { label: t('remove'), danger: true, onSelect: async () => { if (await confirm({ title: t('removeConfirm', { name: p?.name ?? '', programme: programme?.name ?? '' }), confirmLabel: t('remove'), danger: true })) removeMember.mutate({ programmeId, userId: m.userId }); } },
                      ]} />
                  ) : <span />}
                </BodyRow>
              );
            })}
          </div></div>
        )}
      </Surface>
      <AsideNote>{t('note')}</AsideNote>
      {programme ? <MemberSheet programmeId={programme.id} programmeName={programme.name} people={sheet?.editing ? directory : free} editing={sheet?.editing ?? null} open={!!sheet} onOpenChange={(o) => !o && setSheet(null)} /> : null}
    </SettingsPage>
  );
}
