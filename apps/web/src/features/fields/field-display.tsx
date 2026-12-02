'use client';

import { userNumberFormat } from '@/lib/locale-defaults';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn, Tag, TAG_COLORS, type TagColor, CheckIcon, CloseIcon, FileTextIcon, OpenIcon, StarIcon, TerritoriesIcon } from '@kasuwa/ui';
import type { FieldMetadata, Money } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { ActorChip, EntityChip, RecordChip, RefChip, usePlainChips } from './chips';
import { refTarget } from './targets';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');

export const isEmptyValue = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);

// ---- pure helpers (exported for tests) ----

/** Seconds as "1h 30m 5s"; zero parts are dropped. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds === 0) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return [h && `${h}h`, m && `${m}m`, s && `${s}s`].filter(Boolean).join(' ');
}

export function addressLine(v: unknown): string {
  if (!isObj(v)) return '';
  return [v.street1, v.street2, v.landmark, v.city, v.lga, v.state, v.postcode, v.country].map(text).map((s) => s.trim()).filter(Boolean).join(', ');
}

/** "https://www.example.com/a" -> "example.com". */
export function domainOf(url: string): string {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const hrefOf = (url: string): string => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);

/** "+2348033141234" -> "+234 803 314 1234" (Nigerian mobile numbers, as the record tables draw them); anything else is left alone. */
export function groupPhone(p: string): string {
  const m = /^\+234(\d{3})(\d{3})(\d{4})$/.exec(p.replace(/\s+/g, ''));
  return m ? `+234 ${m[1]} ${m[2]} ${m[3]}` : p;
}

export function phoneLabel(calling: unknown, number: unknown): string {
  return [text(calling), text(number)].map((s) => s.trim()).filter(Boolean).join(' ');
}

/** Markdown/plain text of a rich-text value with the markup stripped, for one-line cells. */
export function richTextPlain(v: unknown): string {
  const md = isObj(v) ? text(v.markdown) : text(v);
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~]/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
}

export const geoLabel = (v: unknown): string => (isObj(v) && typeof v.lat === 'number' && typeof v.lng === 'number' ? `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}` : '');

const Muted = ({ children }: { children: ReactNode }) => <span className="text-fg-muted">{children}</span>;

/** Table cells and cards: ₦124.5m, ₦540k; the full amount stays in the title. Falls back to the full format for small or odd values. */
export function compactMoney(m: Money, full: (m: Money) => string): string {
  const digits = userNumberFormat('en', { style: 'currency', currency: m.currencyCode || 'USD' }).resolvedOptions().maximumFractionDigits ?? 2;
  const major = Number(m.amountMinor) / 10 ** digits;
  if (!Number.isFinite(major) || Math.abs(major) < 1000) return full(m);
  const [div, suffix] = Math.abs(major) >= 1e9 ? [1e9, 'bn'] : Math.abs(major) >= 1e6 ? [1e6, 'm'] : [1e3, 'k'];
  const symbol = full({ amountMinor: '0', currencyCode: m.currencyCode }).replace(/[\d.,\s\u00a0]/g, '');
  const n = major / div;
  return `${n < 0 ? '-' : ''}${symbol}${Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : 1).replace(/\.0$/, '')}${suffix}`;
}

/** Several chips on one line; in compact mode the overflow collapses into "+N". */
function ChipRow({ items, compact, max = 2 }: { items: ReactNode[]; compact?: boolean; max?: number }) {
  const shown = compact ? items.slice(0, max) : items;
  const extra = items.length - shown.length;
  return (
    <span className={cn('flex min-w-0 items-center gap-1', !compact && 'flex-wrap')}>
      {shown.map((n, i) => <span key={i} className="min-w-0">{n}</span>)}
      {extra > 0 && <span className="shrink-0 text-xs text-fg-muted">+{extra}</span>}
    </span>
  );
}

export type FieldDisplayProps = {
  field: Pick<FieldMetadata, 'type' | 'apiName' | 'label' | 'options' | 'settings' | 'relation'>;
  value: unknown;
  /** `compact` is one line (table cells, cards); `full` wraps and shows everything (detail pages). */
  mode?: 'compact' | 'full';
  /** Shown when there is no value. Defaults to a muted dash; detail pages pass an editable placeholder. */
  empty?: ReactNode;
};

/**
 * The one read-only renderer for a field value, used by table cells, cards, list rows, the record page and the side
 * panel. References resolve to titles, actors to names; nothing ever falls back to raw JSON except RAW_JSON itself.
 */
export function FieldDisplay({ field, value, mode = 'full', empty }: FieldDisplayProps) {
  const t = useTranslations('fields');
  const fmt = useFormat();
  const compact = mode === 'compact';
  const plain = usePlainChips();
  // An empty owner reads "Unassigned" next to a dashed disc in record tables (record-index design).
  if (isEmptyValue(value) && plain && refTarget(field)?.kind === 'member') {
    return <span className="inline-flex items-center gap-2 text-slate"><span aria-hidden className="size-6 shrink-0 rounded-full border border-dashed border-ring-control" />{t('unassigned')}</span>;
  }
  if (isEmptyValue(value)) return <>{empty ?? <span className="text-slate">–</span>}</>;

  const target = refTarget(field);
  if (target && field.type !== 'ARRAY') return typeof value === 'string' ? <RefChip target={target} id={value} /> : <span className="text-fg-subtle">–</span>;
  if (target && field.type === 'ARRAY') {
    const ids = (Array.isArray(value) ? value : []).filter((x): x is string => typeof x === 'string');
    return <ChipRow compact={compact} items={ids.map((id) => <RefChip key={id} target={target} id={id} />)} />;
  }

  switch (field.type) {
    case 'TEXT':
      return <span className={cn(compact ? 'truncate' : 'whitespace-pre-wrap break-words')}>{text(value)}</span>;
    case 'NUMBER':
    case 'NUMERIC':
    case 'POSITION': {
      const n = Number(value);
      return <span className="tabular-nums">{Number.isFinite(n) ? fmt.number(n) : text(value)}</span>;
    }
    case 'DURATION':
      return <span className="tabular-nums">{formatDuration(Number(value)) || text(value)}</span>;
    case 'BOOLEAN':
      return value ? (
        <span className="inline-flex items-center gap-1"><CheckIcon size={14} className="text-jade-text" aria-hidden />{t('yes')}</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-fg-muted"><CloseIcon size={14} aria-hidden />{t('no')}</span>
      );
    case 'DATE':
      return <span>{fmt.date(text(value))}</span>;
    case 'DATE_TIME':
      return <span>{fmt.dateTime(text(value))}</span>;
    case 'SELECT': {
      const o = field.options?.find((x) => x.value === value);
      return <Tag dot={compact} color={asColor(o?.color)}>{o?.label ?? text(value)}</Tag>;
    }
    case 'MULTI_SELECT': {
      const vals = Array.isArray(value) ? value : [];
      return (
        <ChipRow
          compact={compact}
          items={vals.map((v) => {
            const o = field.options?.find((x) => x.value === v);
            return <Tag key={text(v)} color={asColor(o?.color)}>{o?.label ?? text(v)}</Tag>;
          })}
        />
      );
    }
    case 'RATING': {
      const n = Number(value);
      const max = typeof (field.settings as { max?: unknown } | null)?.max === 'number' ? ((field.settings as { max: number }).max) : 5;
      return (
        <span className="inline-flex items-center gap-0.5" role="img" aria-label={t('ratingOf', { value: n, max })}>
          {Array.from({ length: max }, (_, i) => <StarIcon key={i} size={14} aria-hidden className={i < n ? 'fill-current text-ink' : 'text-ring-control'} />)}
        </span>
      );
    }
    case 'CURRENCY': {
      if (!isObj(value) || value.amountMinor === undefined) return <span>{text(value)}</span>;
      const m = { amountMinor: String(value.amountMinor), currencyCode: text(value.currencyCode) } as Money;
      // Record tables draw the whole amount (the deal's own amount in semibold, derived ones quieter), no trailing .00.
      if (compact && plain) return <span className={cn('tabular-nums', field.apiName === 'amount' ? 'font-semibold' : 'text-slate-strong')}>{fmt.money(m).replace(/[.,]00$/, '')}</span>;
      if (compact) return <span className="font-medium tabular-nums" title={fmt.money(m)}>{compactMoney(m, fmt.money)}</span>;
      return <span className="tabular-nums">{fmt.money(m)} <Muted>{m.currencyCode}</Muted></span>;
    }
    case 'ADDRESS':
      return <span className={cn(compact ? 'truncate' : 'break-words')}>{addressLine(value) || '–'}</span>;
    case 'EMAILS': {
      if (!isObj(value)) return <span>{text(value)}</span>;
      const all = [text(value.primaryEmail), ...(Array.isArray(value.additionalEmails) ? value.additionalEmails.map(text) : [])].filter(Boolean);
      return <ChipRow compact={compact} items={all.map((e) => <EntityChip key={e} href={`mailto:${e}`} className={plain ? 'text-slate-strong' : 'text-jade-text'}>{e}</EntityChip>)} />;
    }
    case 'PHONES': {
      if (!isObj(value)) return <span>{text(value)}</span>;
      const first = phoneLabel(value.primaryPhoneCallingCode, value.primaryPhoneNumber);
      const more = (Array.isArray(value.additionalPhones) ? value.additionalPhones : []).filter(isObj).map((p) => phoneLabel(p.callingCode, p.number));
      return <ChipRow compact={compact} items={[first, ...more].filter(Boolean).map((p) => <EntityChip key={p} href={`tel:${p.replace(/\s+/g, '')}`}>{plain ? groupPhone(p) : p}</EntityChip>)} />;
    }
    case 'LINKS': {
      if (!isObj(value)) return <span>{text(value)}</span>;
      const links = [{ url: text(value.primaryLinkUrl), label: text(value.primaryLinkLabel) }, ...(Array.isArray(value.secondaryLinks) ? value.secondaryLinks.filter(isObj).map((l) => ({ url: text(l.url), label: text(l.label) })) : [])].filter((l) => l.url);
      return (
        <ChipRow
          compact={compact}
          items={links.map((l) => (
            <a key={l.url} href={hrefOf(l.url)} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="inline-flex h-[var(--k-chip-h)] max-w-full items-center gap-1 rounded-full bg-surface-sunken px-2.5 text-sm font-medium text-jade-text shadow-[inset_0_0_0_1px_var(--k-ring-control)] hover:underline">
              <span className="truncate">{l.label || domainOf(l.url)}</span>
              <OpenIcon size={12} aria-hidden className="shrink-0" />
            </a>
          ))}
        />
      );
    }
    case 'FULL_NAME':
      return <span className="truncate">{isObj(value) ? [value.firstName, value.lastName].map(text).filter(Boolean).join(' ') : text(value)}</span>;
    case 'ACTOR':
      return isObj(value) ? <ActorChip actor={value} sourceLabel={(s) => t(`source.${s}`)} /> : <span>{text(value)}</span>;
    case 'RICH_TEXT':
      return <span className={cn(compact ? 'truncate' : 'whitespace-pre-wrap break-words')}>{compact ? richTextPlain(value) : (isObj(value) ? text(value.markdown) : text(value))}</span>;
    case 'FILES': {
      const files = Array.isArray(value) ? value.filter(isObj) : [];
      return <ChipRow compact={compact} items={files.map((f, i) => <EntityChip key={text(f.fileId) || i} icon={<FileTextIcon size={14} aria-hidden className="text-fg-muted" />}>{text(f.label) || t('file')}</EntityChip>)} />;
    }
    case 'ARRAY': {
      const items = Array.isArray(value) ? value : [];
      return <ChipRow compact={compact} items={items.map((v, i) => <Tag key={i}>{isObj(v) ? JSON.stringify(v) : text(v)}</Tag>)} />;
    }
    case 'RAW_JSON':
      return <code className={cn('font-mono text-xs text-fg-muted', compact ? 'truncate' : 'whitespace-pre-wrap break-all')}>{typeof value === 'string' ? value : JSON.stringify(value, null, compact ? 0 : 2)}</code>;
    case 'UUID':
      return <code className="font-mono text-xs text-fg-muted" title={text(value)}>{text(value).slice(0, 8)}</code>;
    case 'MORPH_RELATION':
      return isObj(value) && typeof value.object === 'string' && typeof value.id === 'string' ? <RecordChip object={value.object} id={value.id} /> : <span className="text-fg-subtle">–</span>;
    case 'RELATION':
      // A relation whose metadata names no target: show a short id rather than the raw value.
      return <code className="font-mono text-xs text-fg-muted">{text(value).slice(0, 8)}</code>;
    case 'GEOLOCATION':
      return <span className="inline-flex items-center gap-1"><TerritoriesIcon size={14} aria-hidden className="text-fg-muted" />{geoLabel(value) || '–'}</span>;
    case 'FORMULA': {
      // Formula results are typed by the expression, so render by the runtime shape.
      if (typeof value === 'boolean') return <FieldDisplay field={{ ...field, type: 'BOOLEAN' }} value={value} mode={mode} />;
      if (typeof value === 'number') return <FieldDisplay field={{ ...field, type: 'NUMBER' }} value={value} mode={mode} />;
      if (isObj(value) && value.amountMinor !== undefined) return <FieldDisplay field={{ ...field, type: 'CURRENCY' }} value={value} mode={mode} />;
      return <span>{typeof value === 'object' ? JSON.stringify(value) : text(value)}</span>;
    }
    default:
      return <span>{typeof value === 'object' ? JSON.stringify(value) : text(value)}</span>;
  }
}

