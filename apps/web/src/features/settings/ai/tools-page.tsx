'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LockIcon, Select, Switch, cn } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { aiKeys, useAiTools, useAiUsage, type ToolRow } from '@/features/ai/api';
import { FilterChip, SearchBox } from '@/features/relay/relay-ui';
import { SaveBar, SettingsPage } from '../chrome';
import { capsLabel, monoText } from './ai-ui';

export type ToolGroup = 'read' | 'write' | 'pause' | 'meta';
const GROUPS: ToolGroup[] = ['read', 'write', 'pause', 'meta'];

/** Pure: case-insensitive filter over name and description. */
export const filterTools = (tools: ToolRow[], q: string): ToolRow[] => {
  const s = q.trim().toLowerCase();
  return s ? tools.filter((x) => x.name.toLowerCase().includes(s) || x.description.toLowerCase().includes(s)) : tools;
};

/** Pure: status and kind filters on top of the search. `on` is the switch state after unsaved changes. */
export function narrow(tools: ToolRow[], q: string, status: string, kind: string, on: (x: ToolRow) => boolean): ToolRow[] {
  return filterTools(tools, q).filter((x) => (status === 'off' ? !on(x) : status === 'on' ? on(x) : true) && (kind ? x.kind === kind : true));
}

const cols = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_200px_96px_56px] items-center gap-3 px-5 max-md:grid-cols-[minmax(0,1fr)_56px]';

/** Every tool agents and chat can call, with a per-workspace switch. Core tools stay on. */
export function ToolsPage() {
  const t = useTranslations('w20f.tools');
  const tw = useTranslations('w23d.ai');
  const f = useFormat();
  const qc = useQueryClient();
  const tools = useAiTools();
  const usage = useAiUsage();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const [approvals, setApprovals] = useState<Record<string, 'default' | 'always' | 'never'>>({});
  const mode = (x: ToolRow) => approvals[x.name] ?? x.approval ?? 'default';
  const setMode = (x: ToolRow, v: 'default' | 'always' | 'never') => setApprovals((a) => {
    const next = { ...a };
    if (v === (x.approval ?? 'default')) delete next[x.name]; else next[x.name] = v;
    return next;
  });
  const all = tools.data ?? [];
  const on = (x: ToolRow) => changes[x.name] ?? x.enabled;
  const shown = narrow(all, q, status, kind, on);
  const changed = [...new Set([...Object.keys(changes), ...Object.keys(approvals)])];
  const uses = usage.data?.tools ?? {};

  const toggle = (x: ToolRow, v: boolean) => setChanges((c) => {
    const next = { ...c };
    if (v === x.enabled) delete next[x.name]; else next[x.name] = v;
    return next;
  });
  const save = useMutation({
    mutationFn: () => Promise.all(changed.map((name) => api.put(`/ai/tools/${name}`, { ...(name in changes ? { enabled: changes[name] } : {}), ...(name in approvals ? { approval: approvals[name] } : {}) }))),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: aiKeys.tools }); setChanges({}); setApprovals({}); notify.success(t('saved')); },
    onError: (e) => notify.error(e),
  });
  const summary = changed.length === 1 && changed[0]! in changes && !(changed[0]! in approvals) ? t('turned', { name: changed[0]!, state: changes[changed[0]!] ? t('stateOn') : t('stateOff') }) : t('changedMany', { n: changed.length });

  return (
    <SettingsPage wide title={t('title')} description={t('description')}>
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('find')} className="!w-[260px]" />
        <FilterChip label={t('status')} idle={t('anyStatus')} prefix={false} value={status} onChange={setStatus} anyLabel={t('anyStatus')} options={[{ value: 'on', label: t('turnedOn') }, { value: 'off', label: t('turnedOff') }]} />
        <FilterChip label={t('kindLabel')} idle={t('anyKind')} prefix={false} value={kind} onChange={setKind} anyLabel={t('anyKind')} options={[{ value: 'read', label: t('group.read.filter') }, { value: 'write', label: t('group.write.filter') }, { value: 'pause', label: t('group.pause.filter') }, { value: 'meta', label: t('group.meta.filter') }]} />
      </div>

      <section className="min-w-0 overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]" aria-label={t('title')}>
        <div role="row" className={cn(cols, 'h-10', capsLabel)}>
          <span>{t('col.tool')}</span>
          <span className="max-md:hidden">{t('col.does')}</span>
          <span className="max-md:hidden">{t('col.ask')}</span>
          <span className="text-right max-md:hidden">{t('col.uses')}</span>
          <span className="text-right">{t('col.on')}</span>
        </div>
        {GROUPS.map((g) => {
          const rows = shown.filter((x) => x.kind === g);
          if (!rows.length) return null;
          return (
            <div key={g} role="rowgroup">
              <div className="flex items-baseline gap-2 border-t border-divider bg-surface-sunken px-5 py-3">
                <span className={capsLabel}>{t(`group.${g}.title`)}</span>
                <span className="text-[12px] text-slate">· {t(`group.${g}.note`)}</span>
              </div>
              {rows.map((x) => {
                const live = on(x);
                return (
                  <div key={x.name} role="row" className={cn(cols, 'min-h-[52px] border-t border-divider', !live && 'text-slate')}>
                    <span className="flex min-w-0 flex-col gap-0.5 py-2">
                      <span className="flex items-center gap-2"><span className={cn(monoText, !live && '!text-slate')}>{x.name}</span>{x.source === 'mcp' ? <span className="text-[12px] text-slate">{t('external')}</span> : null}</span>
                      <span className="text-[13px] text-slate-strong md:hidden">{x.description}</span>
                    </span>
                    <span title={x.description} className="line-clamp-2 text-[13px] text-slate-strong max-md:hidden">{x.description}</span>
                    <span className="inline-flex items-center gap-1.5 text-[13px] text-slate max-md:hidden">
                      {x.locked || x.kind === 'pause' ? <><LockIcon size={12} aria-hidden />{t('always')}</> : (
                        <Select
                          aria-label={tw('askFor', { name: x.name })}
                          className="!h-8 !min-h-8 !rounded-nav !px-2 !text-[13px]"
                          value={mode(x)}
                          onValueChange={(v) => setMode(x, v as 'default' | 'always' | 'never')}
                          options={[
                            { value: 'default', label: x.defaultNeedsApproval ? tw('askDefaultYes') : tw('askDefaultNo') },
                            { value: 'always', label: t('alwaysAsks') },
                            { value: 'never', label: t('neverAsks') },
                          ]}
                        />
                      )}
                    </span>
                    <span className="text-right text-[14px] tabular-nums max-md:hidden">{f.number(uses[x.name] ?? 0)}</span>
                    <span className="flex justify-end">
                      <Switch checked={live} disabled={x.locked || save.isPending} onCheckedChange={(v) => toggle(x, v)} aria-label={x.name} />
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
        {tools.isSuccess && shown.length === 0 ? <p className="m-0 border-t border-divider px-5 py-4 text-[14px] text-slate">{t('none')}</p> : null}
        <p className="m-0 border-t border-divider px-5 py-3.5 text-[13px] text-slate">{t('shown', { shown: shown.length, total: all.length })}</p>
      </section>

      <SaveBar dirty={changed.length > 0} saving={save.isPending} summary={summary} onDiscard={() => { setChanges({}); setApprovals({}); }} onSave={() => save.mutate()} />
    </SettingsPage>
  );
}
