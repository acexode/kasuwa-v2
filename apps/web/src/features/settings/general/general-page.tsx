'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { DropdownMenu, GlobeMeridianIcon, ImageIcon, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { notify } from '@/shell/notify';
import { Pill, Seg, relRowBtn, relPrimary } from '@/features/relay/relay-ui';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage, TypeToConfirmDialog } from '../chrome';
import { fileToAvatar } from '../profile/avatar';
import { useAction, useData } from '../security/use-s1';
import { AsideCard, Labelled, LabelledSelect, YouInput, fieldCls } from '../you-ui';
import { AddChip, KeyValue, MoreGlyph, RowBox, TokenChip, dateLabel, moreBtnCls } from '../ws-ui';

type Workspace = { id?: string; name: string; slug: string; logoUrl: string | null; defaultLocale: string; defaultCurrency: string; defaultTimeZone: string; trashRetentionDays: number; embedAllowlist: string[]; languages?: { code: string; name: string }[]; region?: string; createdAt?: string };
type Domain = { domain: string; verified: boolean; tlsStatus: string; dns: { type: string; name: string; value: string; purpose: string }[] } | null;

export const LOCALES = ['en', 'fr', 'pcm', 'ha', 'yo', 'ig'];
export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR', 'XOF', 'XAF', 'UGX', 'TZS', 'RWF', 'EGP', 'MAD'];
/** Names the designs use for the locales and currencies the workspace can default to. */
const LOCALE_NAMES: Record<string, string> = { en: 'English', fr: 'Français', pcm: 'Nigerian Pidgin', ha: 'Hausa', yo: 'Yorùbá', ig: 'Igbo' };
const CURRENCY_NAMES: Record<string, string> = { NGN: 'Nigerian naira', USD: 'US dollar', GBP: 'British pound', EUR: 'Euro', GHS: 'Ghana cedi', KES: 'Kenyan shilling', ZAR: 'South African rand', XOF: 'West African CFA franc', XAF: 'Central African CFA franc', UGX: 'Ugandan shilling', TZS: 'Tanzanian shilling', RWF: 'Rwandan franc', EGP: 'Egyptian pound', MAD: 'Moroccan dirham' };
const REGIONS: Record<string, string> = { ng: 'Lagos, Nigeria', za: 'Johannesburg, South Africa', ke: 'Nairobi, Kenya' };
const TRASH_PRESETS = [7, 14, 30, 90];

export function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Johannesburg', 'UTC'];
  }
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const LANG_CODE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join('').slice(0, 2).toUpperCase() || '?';
const sameList = (a: unknown[], b: unknown[]) => JSON.stringify(a) === JSON.stringify(b);

/** Logo tile: the uploaded picture, or the workspace initials on the dark tile the design uses. */
function LogoTile({ name, src, size }: { name: string; src: string | null; size: 56 | 40 }) {
  const cls = size === 56 ? 'size-14 rounded-[14px] text-[20px]' : 'size-10 rounded-[10px] text-[14px]';
  // eslint-disable-next-line @next/next/no-img-element -- a data URL the user just picked; next/image cannot optimise it
  if (src) return <img src={src} alt="" className={`${cls} flex-none object-cover`} />;
  return <span aria-hidden className={`flex flex-none items-center justify-center bg-ink font-bold text-surface ${cls}`}>{initials(name)}</span>;
}

/** The custom-domain row: connect form, DNS records while unverified, and the verify/remove actions. */
function DomainBlock() {
  const t = useTranslations('w20b');
  const q = useData<Domain>('/workspace/domain');
  const [domain, setDomain] = useState('');
  const set = useAction(() => api.put('/workspace/domain', { domain }), () => setDomain(''));
  const verify = useAction(() => api.post('/workspace/domain/verify'), () => notify.success(t('general.domainVerified')));
  const remove = useAction(() => api.delete('/workspace/domain'));
  const d = q.data;
  return (
    <SettingsBlock title={t('general.domainTitle')} description={t('general.domainHelp')}>
      {d ? (
        <div className="flex flex-col gap-3">
          <RowBox>
            <GlobeMeridianIcon size={18} className="flex-none text-slate-strong" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-medium">{d.domain}</span>
              <span className="text-[12px] text-slate">{d.verified ? t('general.domainLive', { tls: d.tlsStatus }) : t('general.domainWaiting')}</span>
            </span>
            <Pill tone={d.verified ? 'jade' : 'champagne'}>{d.verified ? t('general.connected') : t('general.unverified')}</Pill>
            <DropdownMenu
              align="end"
              trigger={<button type="button" aria-label={t('general.domainActions')} className={moreBtnCls}><MoreGlyph /></button>}
              items={[
                ...(d.verified ? [] : [{ label: t('general.checkDns'), onSelect: () => verify.mutate() }]),
                { label: t('general.removeDomain'), danger: true, onSelect: () => remove.mutate() },
              ]}
            />
          </RowBox>
          {!d.verified && (
            <div className="flex flex-col gap-1.5 text-[13px] text-slate">
              <p className="m-0">{t('general.dnsHelp')}</p>
              {d.dns.map((r) => <code key={r.name + r.type} className="block overflow-x-auto rounded-menu bg-surface-sunken px-3 py-2 font-mono text-[12px] text-ink">{r.type} {r.name} {r.value}</code>)}
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <Labelled label={t('general.domainLabel')} className="flex-1">{(id) => <YouInput id={id} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="crm.example.com" />}</Labelled>
          <button type="button" className={relPrimary} disabled={!domain || set.isPending} onClick={() => set.mutate()}>{t('general.connect')}</button>
        </div>
      )}
    </SettingsBlock>
  );
}

/** Workspace name, logo, address, regional defaults and the owner-only danger zone. */
export function GeneralPage() {
  const t = useTranslations('w20b');
  const ts = useTranslations('wsettings');
  const locale = useLocale();
  const q = useData<Workspace>('/workspace');
  const owner = useData<{ isOwner: boolean; memberId: string | null }>('/workspace/owner');
  const members = useData<{ id: string; name: string; email: string; status: string }[]>('/members/admin');
  const [saved, setSaved] = useState<Workspace | null>(null);
  const [w, setW] = useState<Workspace | null>(null);
  const [langs, setLangs] = useState<{ code: string; name: string }[]>([]);
  const [embed, setEmbed] = useState<string[]>([]);
  const [addingLang, setAddingLang] = useState(false);
  const [langCode, setLangCode] = useState('');
  const [langName, setLangName] = useState('');
  const [addingSite, setAddingSite] = useState(false);
  const [site, setSite] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (q.data) { setSaved(q.data); setW(q.data); setLangs(q.data.languages ?? []); setEmbed(q.data.embedAllowlist); }
  }, [q.data]);
  const zones = useMemo(() => timeZones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') })), []);

  const dirty = !!w && !!saved && (JSON.stringify({ ...w, embedAllowlist: 0, languages: 0 }) !== JSON.stringify({ ...saved, embedAllowlist: 0, languages: 0 }) || !sameList(langs, saved.languages ?? []) || !sameList(embed, saved.embedAllowlist));
  const slugBad = !!w && !SLUG.test(w.slug);

  const save = useAction(() => w ? api.patch('/workspace', {
    name: w.name, slug: w.slug, logoUrl: w.logoUrl || null, defaultLocale: w.defaultLocale, defaultCurrency: w.defaultCurrency,
    defaultTimeZone: w.defaultTimeZone, trashRetentionDays: w.trashRetentionDays, embedAllowlist: embed, ...(langs.length ? { languages: langs } : {}),
  }) : Promise.resolve(), () => notify.success(ts('saved')));
  const del = useAction(async () => { if (w) await api.post('/workspace/delete', { confirm: w.slug }); }, () => { window.location.assign('/'); });

  if (!w || !saved) return <SettingsPage title={t('general.title')}><div /></SettingsPage>;

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    try { setW({ ...w, logoUrl: await fileToAvatar(file, 256) }); } catch (e) { notify.error(e instanceof Error && ['type', 'size'].includes(e.message) ? t('general.logoBad') : e); }
  };
  const addLang = () => {
    const code = langCode.trim().toLowerCase();
    const name = langName.trim() || LOCALE_NAMES[code] || '';
    if (!LANG_CODE.test(code) || !name || langs.some((l) => l.code === code)) return;
    setLangs([...langs, { code, name }]); setLangCode(''); setLangName(''); setAddingLang(false);
  };
  const addSite = () => {
    const raw = site.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+$/.test(raw) || embed.includes(raw)) return;
    setEmbed([...embed, raw]); setSite(''); setAddingSite(false);
  };
  const days = TRASH_PRESETS.includes(w.trashRetentionDays) ? TRASH_PRESETS : [...TRASH_PRESETS, w.trashRetentionDays].sort((a, b) => a - b);
  const ownerMember = (members.data ?? []).find((m) => m.id === owner.data?.memberId);
  const memberCount = (members.data ?? []).filter((m) => m.status === 'active').length;

  return (
    <SettingsPage
      wide
      title={t('general.title')}
      description={t('general.description')}
      aside={
        <>
          <AsideCard title={t('general.preview')}>
            <div className="flex flex-col items-center gap-3 rounded-menu bg-surface-sunken p-5">
              <LogoTile name={w.name} src={w.logoUrl} size={40} />
              <span className="text-center text-[14px] font-semibold">{t('general.signInTo', { name: w.name })}</span>
              <span aria-hidden className="h-8 w-full rounded-nav bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]" />
              <span aria-hidden className="h-8 w-full rounded-nav bg-jade" />
              <span className="font-mono text-[11px] text-slate">{w.slug}.kasuwa.app</span>
            </div>
          </AsideCard>
          <AsideCard title={t('general.about')}>
            <div className="flex flex-col gap-2.5">
              <KeyValue label={t('general.aboutId')} mono>{w.id ? `ws_${w.id.replace(/-/g, '').slice(-8)}` : '—'}</KeyValue>
              <KeyValue label={t('general.aboutRegion')}>{(w.region && REGIONS[w.region]) || w.region || '—'}</KeyValue>
              <KeyValue label={t('general.aboutCreated')}>{dateLabel(w.createdAt, locale) || '—'}</KeyValue>
              <KeyValue label={t('general.aboutOwner')}>{ownerMember?.name || ownerMember?.email || '—'}</KeyValue>
            </div>
          </AsideCard>
        </>
      }
    >
      <SettingsCard>
        <SettingsBlock title={t('general.identity')} description={t('general.identityHelp')}>
          <div className="flex items-start gap-4">
            <LogoTile name={w.name} src={w.logoUrl} size={56} />
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center gap-2">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={t('general.upload')} onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
                <button type="button" className={relRowBtn} onClick={() => fileRef.current?.click()}><ImageIcon size={16} aria-hidden />{t('general.upload')}</button>
                {w.logoUrl ? <button type="button" className="inline-flex h-8 items-center rounded-nav px-3 text-[14px] font-medium text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus" onClick={() => setW({ ...w, logoUrl: null })}>{t('general.removeLogo')}</button> : null}
              </div>
              <p className="m-0 text-[12px] text-slate">{t('general.logoHint')}</p>
            </div>
          </div>
          <Labelled label={t('general.name')}>{(id) => <YouInput id={id} value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />}</Labelled>
          <Labelled label={t('general.address')} hint={slugBad ? undefined : t('general.addressHint')} error={slugBad ? t('general.addressBad') : undefined}>
            {(id) => (
              <div className="flex h-10 min-w-0 items-stretch overflow-hidden rounded-nav bg-surface text-[14px] shadow-[inset_0_0_0_1px_var(--k-ring-control)] focus-within:shadow-[inset_0_0_0_2px_var(--k-focus)]">
                <span className="flex items-center bg-surface-sunken px-3 text-slate">https://</span>
                <input id={id} aria-invalid={slugBad} value={w.slug} onChange={(e) => setW({ ...w, slug: e.target.value.toLowerCase() })} className="min-w-0 flex-1 bg-transparent px-3 text-ink outline-none" />
                <span className="flex items-center px-3 text-slate">.kasuwa.app</span>
              </div>
            )}
          </Labelled>
        </SettingsBlock>

        <DomainBlock />

        <SettingsBlock title={t('general.regional')} description={t('general.regionalHelp')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <LabelledSelect label={t('general.locale')} value={w.defaultLocale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] ?? l }))} onValueChange={(v) => setW({ ...w, defaultLocale: v })} />
            <LabelledSelect label={t('general.timeZone')} value={w.defaultTimeZone} options={zones} onValueChange={(v) => setW({ ...w, defaultTimeZone: v })} />
            <LabelledSelect label={t('general.currency')} hint={t('general.currencyHint')} value={w.defaultCurrency} options={CURRENCIES.map((c) => ({ value: c, label: `${c} · ${CURRENCY_NAMES[c] ?? c}` }))} onValueChange={(v) => setW({ ...w, defaultCurrency: v })} />
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('general.languages')} description={t('general.languagesHelp')}>
          <div className="flex flex-wrap items-center gap-2">
            {langs.map((l, i) => (
              <TokenChip key={l.code} onRemove={langs.length > 1 ? () => setLangs(langs.filter((x) => x.code !== l.code)) : undefined} removeLabel={t('general.removeLanguage', { name: l.name })}>
                {i === 0 ? `★ ${l.name} · ${t('general.default')}` : l.name}
              </TokenChip>
            ))}
            {!addingLang && <AddChip onClick={() => setAddingLang(true)}>{t('general.addLanguage')}</AddChip>}
          </div>
          {addingLang && (
            <div className="flex flex-wrap items-end gap-2">
              <Labelled label={t('general.languageCode')} className="w-28">{(id) => <YouInput id={id} value={langCode} placeholder="pcm" onChange={(e) => { setLangCode(e.target.value); const known = LOCALE_NAMES[e.target.value.trim().toLowerCase()]; if (known && !langName) setLangName(known); }} />}</Labelled>
              <Labelled label={t('general.languageName')} className="min-w-40 flex-1">{(id) => <YouInput id={id} value={langName} onChange={(e) => setLangName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addLang(); }} />}</Labelled>
              <button type="button" className={relPrimary} disabled={!LANG_CODE.test(langCode.trim().toLowerCase()) || !(langName.trim() || LOCALE_NAMES[langCode.trim().toLowerCase()])} onClick={addLang}>{t('general.add')}</button>
            </div>
          )}
          <p className="m-0 text-[12px] text-slate">{t('general.languagesHint')}</p>
        </SettingsBlock>

        <SettingsBlock title={t('general.data')} description={t('general.dataHelp')}>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{t('general.trash')}</span>
            <Seg className="self-start" size={32} label={t('general.trash')} value={String(w.trashRetentionDays)} options={days.map((d) => ({ value: String(d), label: t('general.days', { n: d }) }))} onChange={(v) => setW({ ...w, trashRetentionDays: Number(v) })} />
            <span className="text-[12px] text-slate">{t('general.trashHint')}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{t('general.embed')}</span>
            <div className="flex flex-wrap items-center gap-2">
              {embed.map((o) => <TokenChip key={o} onRemove={() => setEmbed(embed.filter((x) => x !== o))} removeLabel={t('general.removeSite', { site: o })}>{o}</TokenChip>)}
              {!addingSite && <AddChip onClick={() => setAddingSite(true)}>{t('general.addSite')}</AddChip>}
            </div>
            {addingSite && (
              <div className="flex items-center gap-2">
                <input aria-label={t('general.embed')} autoFocus value={site} placeholder="https://intranet.example.com" onChange={(e) => setSite(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addSite(); }} className={fieldCls} />
                <button type="button" className={relPrimary} onClick={addSite}>{t('general.add')}</button>
              </div>
            )}
            <span className="text-[12px] text-slate">{t('general.embedHint')}</span>
          </div>
        </SettingsBlock>

        <SettingsBlock title={t('general.danger')} description={t('general.dangerHelp')} danger>
          <div className="flex items-center gap-4 max-sm:flex-col max-sm:items-start">
            <p className="m-0 flex-1 text-[13px] text-slate">{owner.data?.isOwner ? t('general.deleteBody', { count: memberCount }) : t('general.ownerOnly')}</p>
            {owner.data?.isOwner ? (
              <button type="button" onClick={() => setConfirmOpen(true)} className="inline-flex h-9 flex-none items-center gap-2 rounded-[10px] bg-surface px-4 text-[14px] font-semibold text-status-critical-text shadow-[inset_0_0_0_1px_var(--k-danger)] outline-none hover:bg-status-critical-tint focus-visible:ring-2 focus-visible:ring-focus">
                <WarningIcon size={14} aria-hidden />{t('general.delete')}
              </button>
            ) : null}
          </div>
        </SettingsBlock>
      </SettingsCard>

      <TypeToConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} title={ts('general.deleteTitle')} description={ts('general.deleteBody')}
        phrase={saved.slug} confirmLabel={ts('general.deleteConfirm')} busy={del.isPending} onConfirm={() => del.mutate()} />

      <SaveBar dirty={dirty && !slugBad} saving={save.isPending} onSave={() => save.mutate()} onDiscard={() => { setW(saved); setLangs(saved.languages ?? []); setEmbed(saved.embedAllowlist); }} summary={t('general.summary')} />
    </SettingsPage>
  );
}
