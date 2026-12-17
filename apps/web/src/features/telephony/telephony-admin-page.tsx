'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { EmptyState, LinkIcon, PlusIcon, Select, SettingsIcon, Sheet, Skeleton } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { isHttpUrl } from '@/lib/validate';
import { useConfirm } from '@/shell/confirm';
import { SettingsBlock, SettingsCard, SettingsPage, SaveBar } from '@/features/settings/chrome';
import { Labelled, LabelledSelect, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { BodyRow, HeadRow, Seg, Surface, relPrimary } from '@/features/relay/relay-ui';
import { btnSecondary32, CardHead, ChannelMark, MoreMenu, StatusDot } from '@/features/channels/ch-ui';
import { patch, post, put, useAct, useGet } from './hooks';

type Connection = { id: string; provider: string; name: string; active: boolean; isDefault: boolean; hasApiToken: boolean; webhookPath: string; config: Record<string, unknown> };
type AgentRow = { externalAgentId: string; provider: string; memberId: string | null; state: string };
type Policy = { id: string; programmeId: string | null; retentionDays: number | null; legalHold: boolean };
type Member = { memberId: string; name: string | null };

const KEEP = [30, 90, 180, 365];
const AGENT_COLS = 'minmax(0,1.2fr) 32px minmax(0,1fr) 136px 40px';

/** Create or edit a telephony connection. The webhook secret is shown once, after creation or rotation. */
function ConnectionSheet({ conn, open, onOpenChange }: { conn: Connection | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('telephony.admin');
  const ts = useTranslations('chan.telephony');
  const cfg = (k: string) => String(conn?.config[k] ?? '');
  const fresh = () => ({ provider: conn?.provider ?? 'dialler', name: conn?.name ?? '', baseUrl: cfg('baseUrl'), externalTenantId: cfg('externalTenantId'), consoleUrl: cfg('consoleUrl'), apiToken: '', isDefault: conn?.isDefault ?? true, active: conn?.active ?? true });
  const [f, setF] = useState(fresh);
  const [secret, setSecret] = useState<{ path: string; secret: string } | null>(null);
  useEffect(() => { if (open) { setF(fresh()); setSecret(null); } }, [open, conn?.id]);
  const config = (): Record<string, unknown> => ({ ...(conn?.config ?? {}), baseUrl: f.baseUrl || undefined, externalTenantId: f.externalTenantId || undefined, consoleUrl: f.consoleUrl || undefined });
  type Saved = { webhookSecret?: string; webhookPath?: string };
  const save = useAct<void, Saved>(
    () => (conn
      ? patch<Saved>(`/telephony/connections/${conn.id}`, { name: f.name, config: config(), isDefault: f.isDefault, active: f.active, secrets: f.apiToken ? { apiToken: f.apiToken } : undefined })
      : post<Saved>('/telephony/connections', { provider: f.provider, name: f.name, isDefault: f.isDefault, config: { ...config(), enforceConsent: false }, secrets: f.apiToken ? { apiToken: f.apiToken } : undefined })),
    { success: ts('saved'), onDone: (r) => { if (!conn && r.webhookSecret) setSecret({ path: r.webhookPath ?? '', secret: r.webhookSecret }); else onOpenChange(false); } },
  );
  const rotate = useAct<void, { webhookSecret: string; webhookPath: string }>(() => post<{ webhookSecret: string; webhookPath: string }>(`/telephony/connections/${conn!.id}/rotate-secret`), { onDone: (r) => setSecret({ path: r.webhookPath, secret: r.webhookSecret }) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={conn ? conn.name : t('newConnection')} subtitle={ts('sheetHint')} closeLabel={ts('close')} className="!max-w-[480px]"
      footer={secret ? <button type="button" className={relPrimary} onClick={() => onOpenChange(false)}>{ts('done')}</button> : (
        <><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{ts('cancel')}</button><button type="button" className={relPrimary} disabled={!f.name.trim() || f.name.length > 120 || !isHttpUrl(f.baseUrl) || !isHttpUrl(f.consoleUrl) || save.isPending} onClick={() => save.mutate(undefined)}>{conn ? ts('save') : t('create')}</button></>
      )}>
      <div className="flex flex-col gap-5 p-6">
        {secret ? (
          <div role="status" className="flex flex-col gap-2 rounded-card bg-jade-tint p-4 text-[13px]">
            <span className="text-[14px] font-semibold">{t('secretTitle')}</span>
            <span className="leading-normal text-slate-strong">{t('secretHint')}</span>
            <code className="break-all font-mono text-[12px]">{secret.path}</code>
            <code className="break-all font-mono text-[12px]" data-testid="webhook-secret">{secret.secret}</code>
          </div>
        ) : (
          <>
            {!conn && <LabelledSelect label={t('provider')} value={f.provider} onValueChange={(v) => setF({ ...f, provider: v })} options={[{ value: 'dialler', label: t('providerDialler') }, { value: 'fake', label: t('providerFake') }]} />}
            <Labelled label={t('name')}>{(id) => <YouInput id={id} value={f.name} maxLength={120} onChange={set('name')} />}</Labelled>
            <Labelled label={t('baseUrl')} error={isHttpUrl(f.baseUrl) ? undefined : t('badUrl')}>{(id) => <YouInput id={id} value={f.baseUrl} onChange={set('baseUrl')} placeholder="https://dialler.example.com" />}</Labelled>
            <Labelled label={t('externalTenantId')}>{(id) => <YouInput id={id} value={f.externalTenantId} onChange={set('externalTenantId')} />}</Labelled>
            <Labelled label={t('consoleUrl')} error={isHttpUrl(f.consoleUrl) ? undefined : t('badUrl')}>{(id) => <YouInput id={id} value={f.consoleUrl} onChange={set('consoleUrl')} />}</Labelled>
            <Labelled label={t('apiToken')} hint={conn?.hasApiToken ? ts('tokenKept') : undefined}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={f.apiToken} onChange={set('apiToken')} />}</Labelled>
            <ToggleRow title={ts('isDefault')} hint={ts('isDefaultHint')} checked={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} />
            {conn && <ToggleRow title={ts('active')} hint={ts('activeHint')} checked={f.active} onChange={(v) => setF({ ...f, active: v })} />}
            {conn && <button type="button" className={`${btnSecondary32} self-start`} disabled={rotate.isPending} onClick={() => rotate.mutate(undefined)}>{ts('rotate')}</button>}
          </>
        )}
      </div>
    </Sheet>
  );
}

function ConnectionCard({ conn, onSettings }: { conn: Connection; onSettings: () => void }) {
  const t = useTranslations('telephony.admin');
  const ts = useTranslations('chan.telephony');
  const confirm = useConfirm();
  const remove = useAct((id: string) => api.delete(`/telephony/connections/${id}`));
  const tone = !conn.active ? 'off' : conn.hasApiToken ? 'ok' : 'attention';
  return (
    <Surface className="flex flex-col gap-3 px-6 py-5">
      <div className="flex flex-wrap items-center gap-3">
        <ChannelMark kind="VOICE" />
        <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2.5 text-lg font-semibold">
            {conn.name}
            <StatusDot tone={tone}>{!conn.active ? ts('paused') : conn.hasApiToken ? ts('working') : t('noToken')}</StatusDot>
            {conn.isDefault && <span className="inline-flex h-6 items-center rounded-full bg-jade-tint px-2 text-[12px] font-semibold text-jade-deep">{t('default')}</span>}
          </span>
          <span className="truncate text-[13px] text-slate">{ts('provider', { provider: conn.provider })}</span>
        </span>
        <button type="button" className={btnSecondary32} onClick={onSettings}><SettingsIcon size={16} />{ts('settings')}</button>
        <MoreMenu label={ts('connectionActions')} items={[
          { label: ts('settings'), onSelect: onSettings },
          { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: ts('removeTitle', { name: conn.name }), description: ts('removeBody'), danger: true })) remove.mutate(conn.id); } },
        ]} />
      </div>
      <div className="flex min-w-0 flex-col gap-1 rounded-[10px] bg-surface-sunken p-3">
        <span className="text-[12px] text-slate">{ts('webhook')}</span>
        <code className="break-all font-mono text-[12px] text-slate-strong">{conn.webhookPath}</code>
      </div>
    </Surface>
  );
}

function Agents() {
  const t = useTranslations('telephony.admin');
  const ts = useTranslations('chan.telephony');
  const agents = useGet<AgentRow[]>('/telephony/agents');
  const members = useGet<Member[]>('/routing/agents');
  const save = useAct((v: { a: AgentRow; memberId: string | null }) => put(`/telephony/agents/${v.a.provider}/${v.a.externalAgentId}`, { memberId: v.memberId }), { success: t('saved') });
  const list = agents.data ?? [];
  const mem = members.data ?? [];
  const linked = list.filter((a) => a.memberId).length;
  const UNLINKED = '__none';
  return (
    <Surface className="flex flex-col">
      <div className="px-6 py-5"><CardHead title={t('agents')} hint={ts('agentsHint', { linked, total: list.length })} /></div>
      {agents.isLoading ? <Skeleton className="m-6 h-16" /> : list.length === 0 ? <div className="border-t border-ring p-6"><EmptyState title={t('noAgents')} description={t('agentsHint')} /></div> : (
        <div role="table" aria-label={t('agents')} className="border-t border-ring">
          <HeadRow cols={AGENT_COLS}><span>{ts('col.member')}</span><span /><span>{ts('col.agent')}</span><span>{ts('col.state')}</span><span /></HeadRow>
          {list.map((a) => (
            <BodyRow key={a.externalAgentId} cols={AGENT_COLS} min={56} className="last:border-b-0">
              <MemberSelect value={a.memberId ?? UNLINKED} options={[{ value: UNLINKED, label: ts('chooseMember') }, ...mem.map((m) => ({ value: m.memberId, label: m.name ?? m.memberId.slice(0, 6) }))]} label={t('memberId')} unlinked={!a.memberId} onChange={(v) => save.mutate({ a, memberId: v === UNLINKED ? null : v })} />
              <LinkIcon size={14} className="text-text-disabled" aria-hidden />
              <span className="truncate font-mono text-[13px] text-slate-strong">{a.externalAgentId}</span>
              <span className={`inline-flex h-6 items-center justify-self-start rounded-full px-2 text-[12px] font-semibold ${a.state === 'AVAILABLE' ? 'bg-jade-tint text-jade-deep' : a.state === 'WRAP_UP' ? 'bg-champagne-tint text-champagne-text' : a.state === 'OFFLINE' ? 'bg-divider text-slate-strong' : 'bg-status-available-tint text-status-available-text'}`}>{ts(`state.${a.state}`)}</span>
              <MoreMenu label={ts('agentActions')} items={[{ label: ts('unlink'), disabled: !a.memberId, onSelect: () => save.mutate({ a, memberId: null }) }]} />
            </BodyRow>
          ))}
        </div>
      )}
    </Surface>
  );
}

/** Member picker of one agent row; an unlinked agent shows the prompt in champagne. */
function MemberSelect({ value, options, onChange, label, unlinked }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; label: string; unlinked: boolean }) {
  return (
    <span className={unlinked ? 'text-champagne-text' : ''}>
      <Select aria-label={label} className="!h-9 !min-h-9 !rounded-[10px] !bg-surface !px-2 !text-[14px]" value={value} options={options} onValueChange={onChange} />
    </span>
  );
}

/** Recording and outbound-call settings on one save bar. */
function CallSettings({ conn }: { conn: Connection | undefined }) {
  const t = useTranslations('chan.telephony');
  const policies = useGet<Policy[]>('/telephony/recording-policies');
  const policy = (policies.data ?? []).find((p) => p.programmeId === null) ?? policies.data?.[0];
  const saved = { days: policy?.retentionDays ?? null, hold: policy?.legalHold ?? false, consent: conn?.config.enforceConsent === true };
  const [d, setD] = useState(saved);
  useEffect(() => { setD({ days: policy?.retentionDays ?? null, hold: policy?.legalHold ?? false, consent: conn?.config.enforceConsent === true }); }, [policy?.retentionDays, policy?.legalHold, conn?.config.enforceConsent]);
  const dirty = d.days !== saved.days || d.hold !== saved.hold || d.consent !== saved.consent;
  const save = useAct(async () => {
    if (d.days !== saved.days || d.hold !== saved.hold) await put('/telephony/recording-policies', { retentionDays: d.days, legalHold: d.hold });
    if (conn && d.consent !== saved.consent) await patch(`/telephony/connections/${conn.id}`, { config: { ...conn.config, enforceConsent: d.consent } });
  }, { success: t('saved') });
  const opts = [...new Set([...KEEP, ...(d.days && !KEEP.includes(d.days) ? [d.days] : [])])].sort((a, b) => a - b);
  return (
    <>
      <SettingsCard>
        <SettingsBlock title={t('recording.title')} description={t('recording.hint')}>
          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium">{t('recording.keep')}</span>
            <Seg label={t('recording.keep')} value={String(d.days ?? 'forever')} onChange={(v) => setD({ ...d, days: v === 'forever' ? null : Number(v) })}
              options={[...opts.map((n) => ({ value: String(n), label: t('recording.days', { count: n }) })), { value: 'forever', label: t('recording.forever') }]} size={32} />
            <span className="text-[13px] text-slate">{t('recording.holdNote')}</span>
          </div>
          <ToggleRow title={t('recording.hold')} hint={t('recording.holdHint')} checked={d.hold} onChange={(v) => setD({ ...d, hold: v })} />
        </SettingsBlock>
        <SettingsBlock title={t('outbound.title')} description={t('outbound.hint')}>
          {conn ? <ToggleRow title={t('outbound.consent')} hint={t('outbound.consentHint')} checked={d.consent} onChange={(v) => setD({ ...d, consent: v })} /> : <p className="m-0 text-[13px] text-slate">{t('outbound.needsConnection')}</p>}
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(undefined)} onDiscard={() => setD(saved)} summary={t('unsavedSummary')} />
    </>
  );
}

export function TelephonyAdminPage() {
  const t = useTranslations('telephony.admin');
  const ts = useTranslations('chan.telephony');
  const conns = useGet<Connection[]>('/telephony/connections');
  const [sheet, setSheet] = useState<{ open: boolean; conn: Connection | null }>({ open: false, conn: null });
  const list = conns.data ?? [];
  const live = list.find((c) => c.isDefault && c.active) ?? list.find((c) => c.active);
  return (
    <SettingsPage wide title={ts('title')} description={ts('description')} actions={<button type="button" className={relPrimary} onClick={() => setSheet({ open: true, conn: null })}><PlusIcon size={16} />{t('newConnection')}</button>}>
      {conns.isLoading ? <Skeleton className="h-24 w-full" /> : list.length === 0
        ? <EmptyState title={ts('noConnections')} description={ts('noConnectionsHint')} />
        : list.map((c) => <ConnectionCard key={c.id} conn={c} onSettings={() => setSheet({ open: true, conn: c })} />)}
      {list.length > 0 && <Agents />}
      {list.length > 0 && <CallSettings conn={live} />}
      <ConnectionSheet conn={sheet.conn} open={sheet.open} onOpenChange={(o) => setSheet({ ...sheet, open: o })} />
    </SettingsPage>
  );
}
