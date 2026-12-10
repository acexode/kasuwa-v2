'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, Banner, EditIcon, EmptyState, PlusIcon, RoutingIcon, Skeleton, Switch, TrashIcon } from '@kasuwa/ui';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '@/features/settings/chrome';
import { MoreMenu, NoteBar } from '@/features/channels/ch-ui';
import { BodyRow, HeadRow, RelayTabs, Surface, relPrimary } from '@/features/relay/relay-ui';
import { describeCriteria, type RuleField } from './rules-summary';
import { EscalationRuleSheet, RoutingRuleSheet } from './ticket-rule-sheets';
import { useTicketRules, type EscalationRule, type RoutingRule } from './use-ticket-rules';

const ROUTING_COLS = '72px minmax(0,1fr) 200px 88px 40px';
const ESC_COLS = 'minmax(0,1fr) 200px 88px 40px';

/** Settings > Channels > Ticket rules: which queue a new ticket lands in, and what happens when an SLA is at risk. */
export function TicketRulesPage() {
  const t = useTranslations('w24b.rules');
  const locale = useLocale();
  const confirm = useConfirm();
  const api = useTicketRules();
  const [tab, setTab] = useState<'routing' | 'escalation'>('routing');
  const [routingSheet, setRoutingSheet] = useState<{ open: boolean; rule: RoutingRule | null }>({ open: false, rule: null });
  const [escSheet, setEscSheet] = useState<{ open: boolean; rule: EscalationRule | null }>({ open: false, rule: null });

  const queueName = (id: string | undefined) => api.queues.find((q) => q.id === id)?.name ?? t('unknownQueue');
  const memberName = (id: string) => api.members.find((m) => m.memberId === id)?.name ?? t('unknownMember');
  const list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' });
  const either = new Intl.ListFormat(locale, { style: 'long', type: 'disjunction' });

  const describe = (criteria: RoutingRule['criteria']) =>
    describeCriteria(
      criteria,
      {
        empty: t('summary.every'),
        advanced: t('summary.advanced'),
        join: t('summary.and'),
        phrase: (field, kind, values) => t(`summary.${kind}`, { field: t(`summary.fieldNames.${field}`), values: kind === 'oneOf' ? either.format(values) : values[0] ?? '' }),
      },
      (field: RuleField, v) => (field === 'subject' ? v : t(`values.${field}.${v}`)),
    );
  const actionText = (a: EscalationRule['actions'][number]) =>
    a.type === 'raise_priority' ? t('summary.raise')
      : a.type === 'reassign' ? (a.queueId ? t('summary.toQueue', { name: queueName(a.queueId) }) : t('summary.toMember', { name: memberName(a.memberId ?? '') }))
        : a.assignee ? t('summary.notifyAssignee') : t('summary.notifyMembers', { names: list.format((a.memberIds ?? []).map(memberName)) });
  const escSummary = (r: EscalationRule) => {
    const only = describe(r.criteria);
    const scope = only === t('summary.every') ? '' : t('summary.onlyIf', { when: only });
    return t('summary.escalation', { event: t(`events.${r.onEvent}.${r.milestone ?? 'any'}`), scope, actions: list.format(r.actions.map(actionText)) });
  };

  const guard = async (run: () => Promise<void>) => { try { await run(); } catch (e) { notify.error(e); } };
  const remove = async (name: string, run: () => Promise<void>) => {
    if (await confirm({ title: t('deleteConfirm', { name }), danger: true, confirmLabel: t('delete') })) await guard(run);
  };

  const loading = api.routing.isLoading || api.escalation.isLoading;
  const failed = api.routing.isError || api.escalation.isError;
  const routing = [...(api.routing.data ?? [])].sort((a, b) => a.position - b.position);
  const escalation = api.escalation.data ?? [];
  const newBtn = (
    <button type="button" className={relPrimary} disabled={!api.canEdit} onClick={() => (tab === 'routing' ? setRoutingSheet({ open: true, rule: null }) : setEscSheet({ open: true, rule: null }))}>
      <PlusIcon size={16} aria-hidden />{tab === 'routing' ? t('routing.new') : t('escalation.new')}
    </button>
  );
  const switchOff = routing.filter((r) => !r.isActive).length;

  return (
    <SettingsPage
      wide
      title={t('title')}
      description={t('description')}
      actions={newBtn}
      tabs={<RelayTabs label={t('title')} value={tab} onChange={(v) => setTab(v as 'routing' | 'escalation')} tabs={[{ key: 'routing', label: t('tabs.routing'), count: routing.length }, { key: 'escalation', label: t('tabs.escalation'), count: escalation.length }]} />}
    >
      {!api.canEdit && <Banner tone="info" title={t('readOnly')}>{t('readOnlyHint')}</Banner>}
      {failed ? <Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner> : loading ? <Skeleton className="h-64 w-full" /> : tab === 'routing' ? (
        <>
          {routing.length > 0 && <NoteBar icon={<RoutingIcon size={16} />}>{t('routing.note', { off: switchOff })}</NoteBar>}
          <Surface>
            {routing.length === 0 ? (
              <div className="p-6"><EmptyState icon={<RoutingIcon size={20} />} title={t('routing.emptyTitle')} description={t('routing.emptyHint')} action={api.canEdit ? <button type="button" className={relPrimary} onClick={() => setRoutingSheet({ open: true, rule: null })}>{t('routing.new')}</button> : undefined} /></div>
            ) : (
              <div role="table" aria-label={t('tabs.routing')} className="overflow-x-auto">
                <div className="min-w-[800px]">
                  <HeadRow cols={ROUTING_COLS}><span>{t('col.order')}</span><span>{t('col.rule')}</span><span>{t('col.queue')}</span><span>{t('col.active')}</span><span /></HeadRow>
                  {routing.map((r, i) => (
                    <BodyRow key={r.id} cols={ROUTING_COLS} min={64} className={r.isActive ? '' : 'text-slate'}>
                      <span className="flex items-center gap-1">
                        <span className="w-4 text-center text-[13px] font-semibold tabular-nums text-slate-strong">{i + 1}</span>
                        <span className="flex flex-col">
                          <button type="button" aria-label={t('moveUp', { name: r.name })} disabled={!api.canEdit || i === 0} onClick={() => void guard(() => api.moveRouting(r.id, -1))} className="flex h-4 w-5 items-center justify-center rounded-[4px] text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-30"><ArrowUpIcon size={12} aria-hidden /></button>
                          <button type="button" aria-label={t('moveDown', { name: r.name })} disabled={!api.canEdit || i === routing.length - 1} onClick={() => void guard(() => api.moveRouting(r.id, 1))} className="flex h-4 w-5 items-center justify-center rounded-[4px] text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-30"><ArrowDownIcon size={12} aria-hidden /></button>
                        </span>
                      </span>
                      <span className="flex min-w-0 flex-col py-2">
                        <span className="truncate font-semibold text-ink">{r.name}</span>
                        <span className="text-[12.5px] leading-snug text-slate">{t('summary.routing', { when: describe(r.criteria), queue: queueName(r.queueId) })}</span>
                      </span>
                      <span className="truncate text-[14px]">{queueName(r.queueId)}</span>
                      <Switch checked={r.isActive} disabled={!api.canEdit} aria-label={t('toggle', { name: r.name })} onCheckedChange={(on) => void guard(() => api.setRoutingActive(r.id, on))} />
                      <MoreMenu label={t('more', { name: r.name })} items={[
                        { label: t('edit'), icon: <EditIcon size={16} aria-hidden />, onSelect: () => setRoutingSheet({ open: true, rule: r }) },
                        { label: t('delete'), icon: <TrashIcon size={16} aria-hidden />, danger: true, disabled: !api.canEdit, onSelect: () => void remove(r.name, () => api.removeRouting(r.id)) },
                      ]} />
                    </BodyRow>
                  ))}
                </div>
              </div>
            )}
          </Surface>
          <p className="m-0 text-[13px] text-slate">{t('routing.fallback')}</p>
        </>
      ) : (
        <Surface>
          {escalation.length === 0 ? (
            <div className="p-6"><EmptyState icon={<RoutingIcon size={20} />} title={t('escalation.emptyTitle')} description={t('escalation.emptyHint')} action={api.canEdit ? <button type="button" className={relPrimary} onClick={() => setEscSheet({ open: true, rule: null })}>{t('escalation.new')}</button> : undefined} /></div>
          ) : (
            <div role="table" aria-label={t('tabs.escalation')} className="overflow-x-auto">
              <div className="min-w-[760px]">
                <HeadRow cols={ESC_COLS}><span>{t('col.rule')}</span><span>{t('col.fires')}</span><span>{t('col.active')}</span><span /></HeadRow>
                {escalation.map((r) => (
                  <BodyRow key={r.id} cols={ESC_COLS} min={64} className={r.isActive ? '' : 'text-slate'}>
                    <span className="flex min-w-0 flex-col py-2">
                      <span className="truncate font-semibold text-ink">{r.name}</span>
                      <span className="text-[12.5px] leading-snug text-slate">{escSummary(r)}</span>
                    </span>
                    <span className="text-[14px]">{t(`escalation.on.${r.onEvent}`)}</span>
                    <Switch checked={r.isActive} disabled={!api.canEdit} aria-label={t('toggle', { name: r.name })} onCheckedChange={(on) => void guard(() => api.setEscalationActive(r.id, on))} />
                    <MoreMenu label={t('more', { name: r.name })} items={[
                      { label: t('edit'), icon: <EditIcon size={16} aria-hidden />, onSelect: () => setEscSheet({ open: true, rule: r }) },
                      { label: t('delete'), icon: <TrashIcon size={16} aria-hidden />, danger: true, disabled: !api.canEdit, onSelect: () => void remove(r.name, () => api.removeEscalation(r.id)) },
                    ]} />
                  </BodyRow>
                ))}
              </div>
            </div>
          )}
        </Surface>
      )}
      <RoutingRuleSheet open={routingSheet.open} rule={routingSheet.rule} onOpenChange={(o) => setRoutingSheet((s) => ({ ...s, open: o }))} queues={api.queues} disabled={!api.canEdit} onSave={(input) => api.saveRouting(routingSheet.rule?.id ?? null, input)} />
      <EscalationRuleSheet open={escSheet.open} rule={escSheet.rule} onOpenChange={(o) => setEscSheet((s) => ({ ...s, open: o }))} queues={api.queues} members={api.members} disabled={!api.canEdit} onSave={(input) => api.saveEscalation(escSheet.rule?.id ?? null, input)} />
    </SettingsPage>
  );
}
