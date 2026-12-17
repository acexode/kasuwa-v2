'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LockIcon, PlusIcon, Switch, cn } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useAiSettings, useAiUsage, useModels, useSaveSettings, type AiSettings, type AiUsage, type ModelInfo } from '@/features/ai/api';
import { relRowBtn } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { AsideCard, AsideNote, LabelledSelect, ToggleRow } from '../you-ui';
import { aiCard, ChipEditor, StatLine, StatusDot, TierPill } from './ai-ui';
import { ProviderKeyDialog } from './provider-key-dialog';

/** Everything the page edits, as plain values so "unsaved" is a string compare. */
export type ModelsDraft = {
  enabled: string[] | null;
  regions: string[];
  providers: string[];
  sensitive: string[];
  redaction: boolean;
  cache: boolean;
  retention: string;
  smart: string;
  fast: string;
  fallback: boolean;
  /** Monthly credit limit as a digit string; empty means no limit. */
  limit: string;
};

const AUTO = '__auto';
export const REGIONS = ['us', 'eu', 'global', 'local'] as const;
export const PROVIDERS = ['anthropic', 'openai', 'google', 'openai-compatible'] as const;

export const toDraft = (s: AiSettings): ModelsDraft => ({
  enabled: s.enabledModels,
  regions: s.allowedRegions ?? [],
  providers: s.allowedProviders ?? [],
  sensitive: s.sensitiveFields,
  redaction: s.redactionEnabled,
  cache: s.cacheEnabled,
  retention: String(s.auditRetentionDays),
  smart: s.defaultSmartModel ?? '',
  fast: s.defaultFastModel ?? '',
  fallback: !!s.fallbackEnabled,
  limit: s.monthlyCreditLimit === null ? '' : String(s.monthlyCreditLimit),
});

/** Pure: the API body for a draft. An empty list of regions or providers means "no limit" (null). */
export const toPatch = (d: ModelsDraft): Partial<AiSettings> => ({
  enabledModels: d.enabled,
  allowedRegions: d.regions.length ? d.regions : null,
  allowedProviders: d.providers.length ? d.providers : null,
  sensitiveFields: d.sensitive,
  redactionEnabled: d.redaction,
  cacheEnabled: d.cache,
  auditRetentionDays: Math.min(1095, Math.max(1, Number(d.retention) || 90)),
  defaultSmartModel: d.smart || null,
  defaultFastModel: d.fast || null,
  fallbackEnabled: d.fallback,
  monthlyCreditLimit: Number(d.limit) > 0 ? Math.round(Number(d.limit)) : null,
});

export const LIMIT_PRESETS = [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000];

/** Pure: which parts of the page changed, for the "Unsaved changes" pill. */
export function changedParts(a: ModelsDraft, b: ModelsDraft): Array<'defaults' | 'models' | 'regions' | 'masking' | 'cost'> {
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const out: Array<'defaults' | 'models' | 'regions' | 'masking' | 'cost'> = [];
  if (!same([a.smart, a.fast, a.fallback], [b.smart, b.fast, b.fallback])) out.push('defaults');
  if (!same(a.enabled, b.enabled)) out.push('models');
  if (!same([a.regions, a.providers], [b.regions, b.providers])) out.push('regions');
  if (!same([a.sensitive, a.redaction], [b.sensitive, b.redaction])) out.push('masking');
  if (!same([a.cache, a.retention, a.limit], [b.cache, b.retention, b.limit])) out.push('cost');
  return out;
}

const MARKS: Record<string, { name: string; letter: string; tone: string }> = {
  anthropic: { name: 'Anthropic', letter: 'A', tone: 'bg-ai-anthropic' },
  openai: { name: 'OpenAI', letter: 'O', tone: 'bg-ai-openai' },
  google: { name: 'Google', letter: 'G', tone: 'bg-ai-google' },
};

const modelRow = 'grid min-h-11 grid-cols-[minmax(0,1fr)_88px_120px_160px_40px] items-center gap-3 border-t border-divider text-[14px] max-md:grid-cols-[minmax(0,1fr)_auto_40px] max-md:gap-x-3 max-md:py-2';

function ProviderCard({ provider, models, usage, isOn, onToggle, keyInfo }: { provider: string; models: ModelInfo[]; usage: AiUsage | undefined; isOn: (id: string) => boolean; onToggle: (id: string, on: boolean) => void; keyInfo?: { last4: string; baseUrl?: string; model?: string } }) {
  const [keyOpen, setKeyOpen] = useState(false);
  const t = useTranslations('w20f.models');
  const f = useFormat();
  const own = provider === 'openai-compatible';
  const mark = MARKS[provider];
  const working = models.some((m) => m.available);
  const total = usage?.models.reduce((n, m) => n + m.credits, 0) ?? 0;
  const regionOf = (m: ModelInfo) => t(`region.${m.region}`);
  const spend = (m: ModelInfo) => {
    const u = usage?.models.find((x) => x.model === m.id);
    if (!u || !total) return '—';
    return t('spend', { amount: f.money({ amountMinor: String(u.costMinor), currencyCode: usage?.credits.currency ?? 'NGN' }), pct: Math.round((u.credits / total) * 100) });
  };
  return (
    <section className={aiCard}>
      <div className="flex items-center gap-3">
        <span aria-hidden className={cn('flex size-10 flex-none items-center justify-center rounded-nav text-[16px] font-bold text-white', own ? 'bg-slate' : mark?.tone)}>{own ? '⌂' : mark?.letter}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 text-[16px] font-semibold">
            {own ? t('own.title') : mark?.name}
            {!own ? <StatusDot tone={working ? 'jade' : 'champagne'}>{working ? t('working') : t('keyNeeded')}</StatusDot> : null}
          </span>
          <span className="text-[13px] text-slate">
            {own ? t('own.hint') : working ? t('workingHint', { region: models[0] ? regionOf(models[0]) : '' }) : t('noKey')}
          </span>
        </span>
        <button type="button" onClick={() => setKeyOpen(true)} className={relRowBtn}>
          {working && !own ? <LockIcon size={16} aria-hidden /> : <PlusIcon size={16} aria-hidden />}
          {own ? t('addEndpoint') : working ? t('key') : t('addKey')}
        </button>
        <ProviderKeyDialog provider={provider} open={keyOpen} onOpenChange={setKeyOpen} current={keyInfo} name={own ? t('own.title') : mark?.name ?? provider} />
      </div>
      {models.map((m) => {
        const on = m.available && isOn(m.id);
        return (
          <div key={m.id} className={modelRow}>
            <span className="font-medium">{m.label}</span>
            <TierPill tier={m.tier}>{t(`tier.${m.tier}`)}</TierPill>
            <span className="text-[13px] text-slate max-md:hidden">{regionOf(m)}</span>
            <span className="text-[13px] text-slate-strong max-md:hidden">{spend(m)}</span>
            <Switch checked={on} disabled={!m.available} onCheckedChange={(v) => onToggle(m.id, v)} aria-label={m.label} />
          </div>
        );
      })}
    </section>
  );
}

export function ModelsPage() {
  const t = useTranslations('w20f.models');
  const tw = useTranslations('w23d.ai');
  const f = useFormat();
  const models = useModels();
  const settings = useAiSettings();
  const usage = useAiUsage();
  const save = useSaveSettings();
  const [edit, setEdit] = useState<ModelsDraft | null>(null);
  const base = useMemo(() => (settings.data ? toDraft(settings.data) : null), [settings.data]);
  const d = edit ?? base;

  // Test models are for sandboxes; the design leaves them out.
  const all = (models.data ?? []).filter((m) => m.provider !== 'mock');
  const byProvider = (p: string) => all.filter((m) => m.provider === p);
  const dirty = !!d && !!base && !!edit && JSON.stringify(edit) !== JSON.stringify(base);
  if (!d || !base) return <SettingsPage title={t('title')} crumb={t('crumb')} description={t('description')}>{null}</SettingsPage>;

  const set = (patch: Partial<ModelsDraft>) => setEdit({ ...d, ...patch });
  const isOn = (id: string) => (d.enabled === null ? true : d.enabled.includes(id));
  const toggle = (id: string, on: boolean) => {
    const start = d.enabled ?? models.data?.map((m) => m.id) ?? [];
    set({ enabled: on ? [...new Set([...start, id])] : start.filter((x) => x !== id) });
  };
  const choices = (tier: 'smart' | 'fast') => [
    { value: AUTO, label: t('defaults.auto') },
    ...all.filter((m) => m.tier === tier && m.available && isOn(m.id)).map((m) => ({ value: m.id, label: m.label })),
  ];
  const parts = changedParts(base, d);
  const retentionOk = Number(d.retention) >= 1 && Number(d.retention) <= 1095;
  const u = usage.data;
  const month = u ? new Date(u.month).toLocaleDateString(f.locale, { month: 'long', timeZone: 'UTC' }) : '';
  const left = u?.credits.balance ?? null;
  const used = u?.credits.used ?? 0;
  const lim = u?.credits.limit ?? null;
  const limState = u?.credits.limitState ?? 'none';
  const pct = lim !== null ? (u?.credits.percentUsed ?? 0) : left === null ? 0 : (used / Math.max(1, used + left)) * 100;
  const limitOptions = [
    { value: '', label: t('cost.limitNone') },
    ...[...new Set([...LIMIT_PRESETS, ...(Number(d.limit) > 0 ? [Number(d.limit)] : [])])].sort((x, y) => x - y).map((n) => ({ value: String(n), label: t('cost.limitOption', { n: f.number(n) }) })),
  ];
  const barTone = limState === 'reached' ? 'bg-danger' : limState === 'warning' ? 'bg-champagne' : 'bg-jade';
  const nf = (n: number) => f.number(Math.round(n));

  return (
    <SettingsPage
      title={t('title')}
      crumb={t('crumb')}
      description={t('description')}
      aside={
        <>
          <AsideCard title={t('use.title', { month })} className="!gap-2.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline gap-2 text-[14px] tabular-nums">
                <span className="flex-1 font-medium">{t('use.credits')}</span>
                {lim !== null ? <><span className="font-semibold">{nf(used)}</span><span className="text-slate">{t('use.of', { n: nf(lim) })}</span></> : left === null ? <span className="font-semibold">{nf(used)}</span> : <><span className="font-semibold">{nf(left)}</span><span className="text-slate">{t('use.left')}</span></>}
              </div>
              {left !== null || lim !== null ? <span role="presentation" className="block h-2 overflow-hidden rounded-full bg-divider"><span className={cn('block h-full rounded-full', barTone)} style={{ width: `${Math.min(100, pct)}%` }} /></span> : null}
              {limState === 'reached' || limState === 'warning' ? (
                <span role="status" className={cn('text-[12px] font-medium', limState === 'reached' ? 'text-danger' : 'text-ink')}>{limState === 'reached' ? t('use.reached') : t('use.warning', { pct: Math.round(u?.credits.percentUsed ?? 0) })}</span>
              ) : null}
              <span className="text-[12px] text-slate">{t('use.used', { n: nf(used) })}</span>
            </div>
            <div>
              <StatLine label={t('use.chats')} value={f.number(u?.counts.chats ?? 0)} />
              <StatLine label={t('use.summaries')} value={f.number(u?.counts.summaries ?? 0)} />
              <StatLine label={t('use.runs')} value={f.number(u?.counts.agentRuns ?? 0)} />
              <StatLine strong label={t('use.cost')} value={f.money({ amountMinor: String(u?.credits.costMinor ?? 0), currencyCode: u?.credits.currency ?? 'NGN' })} />
            </div>
          </AsideCard>
          <AsideNote>{t('mockNote')}</AsideNote>
        </>
      }
    >
      <SettingsCard>
        <SettingsBlock title={t('defaults.title')} description={t('defaults.description')}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <LabelledSelect label={t('defaults.smart')} value={d.smart || AUTO} options={choices('smart')} onValueChange={(v) => set({ smart: v === AUTO ? '' : v })} />
            <LabelledSelect label={t('defaults.fast')} value={d.fast || AUTO} options={choices('fast')} onValueChange={(v) => set({ fast: v === AUTO ? '' : v })} />
          </div>
          <ToggleRow title={t('defaults.fallback')} hint={tw('fallbackHint')} checked={d.fallback} onChange={(fallback) => set({ fallback })} />
        </SettingsBlock>
      </SettingsCard>

      {(['anthropic', 'openai', 'google'] as const).map((p) => <ProviderCard key={p} provider={p} models={byProvider(p)} usage={u} isOn={isOn} onToggle={toggle} keyInfo={settings.data?.providerKeys?.[p]} />)}
      <ProviderCard provider="openai-compatible" models={byProvider('openai-compatible').filter((m) => m.available)} usage={u} isOn={isOn} onToggle={toggle} keyInfo={settings.data?.providerKeys?.['openai-compatible']} />

      <SettingsCard>
        <SettingsBlock title={t('regions.title')} description={t('regions.description')}>
          <ChipEditor values={d.regions} onChange={(regions) => set({ regions })} options={[...REGIONS]} label={(r) => t(`region.${r}`)} addLabel={t('regions.add')} removeLabel={(r) => t('remove', { name: t(`region.${r}`) })} />
          {d.regions.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('regions.any')}</p> : null}
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{t('regions.providers')}</span>
            <ChipEditor values={d.providers} onChange={(providers) => set({ providers })} options={[...PROVIDERS]} label={(p) => (p === 'openai-compatible' ? t('own.title') : MARKS[p]?.name ?? p)} addLabel={t('regions.addProvider')} removeLabel={(p) => t('remove', { name: p })} />
            {d.providers.length === 0 ? <span className="text-[13px] text-slate">{t('regions.anyProvider')}</span> : null}
          </div>
        </SettingsBlock>
        <SettingsBlock title={t('never.title')} description={t('never.description')}>
          <ChipEditor values={d.sensitive} onChange={(sensitive) => set({ sensitive })} label={(x) => x} addLabel={t('never.add')} removeLabel={(x) => t('remove', { name: x })} placeholder={t('never.placeholder')} />
          <ToggleRow title={t('never.mask')} hint={t('never.maskHint')} checked={d.redaction} onChange={(redaction) => set({ redaction })} />
        </SettingsBlock>
        <SettingsBlock title={t('cost.title')} description={t('cost.description')}>
          <ToggleRow title={t('cost.cache')} checked={d.cache} onChange={(cache) => set({ cache })} />
          <label className="flex w-[420px] max-w-full flex-col gap-1">
            <span className="text-[13px] font-medium">{t('cost.retention')}</span>
            <input
              inputMode="numeric"
              aria-invalid={!retentionOk}
              value={d.retention}
              onChange={(e) => set({ retention: e.target.value.replace(/\D/g, '') })}
              className="h-10 w-full min-w-0 rounded-nav bg-surface px-3 text-[14px] tabular-nums text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:shadow-[inset_0_0_0_2px_var(--k-focus)]"
            />
            {retentionOk ? <span className="text-[12px] text-slate">{t('cost.retentionHint')}</span> : <span role="alert" className="text-[12px] text-status-critical-text">{t('cost.retentionInvalid')}</span>}
          </label>
          <div className="w-[420px] max-w-full">
            <LabelledSelect label={t('cost.limitLabel')} value={d.limit} options={limitOptions} onValueChange={(limit) => set({ limit })} />
          </div>
        </SettingsBlock>
      </SettingsCard>

      <SaveBar
        dirty={dirty}
        canSave={retentionOk}
        saving={save.isPending}
        summary={parts.map((p) => t(`summary.${p}`)).join(' · ')}
        onDiscard={() => setEdit(null)}
        onSave={() => save.mutate(toPatch(d), { onSuccess: () => { setEdit(null); notify.success(t('saved')); }, onError: (e) => notify.error(e) })}
      />
    </SettingsPage>
  );
}
