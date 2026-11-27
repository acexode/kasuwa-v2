'use client';

import { useState } from 'react';
import { cn } from '../lib/cn';
import { Input, Select } from './actions';

/* ---------- Money ---------- */
/** Parse a user-typed decimal ("1,250,000.5") into integer minor units as a string, without floats. */
export function parseMinor(text: string, decimals = 2): string | null {
  const t = text.replace(/[,\s]/g, '');
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  const [whole = '0', frac = ''] = t.split('.');
  const minor = (whole + frac.padEnd(decimals, '0').slice(0, decimals)).replace(/^0+(?=\d)/, '');
  return minor || '0';
}

export function formatMinor(minor: string, decimals = 2): string {
  const neg = minor.startsWith('-');
  const digits = (neg ? minor.slice(1) : minor).padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = digits.slice(digits.length - decimals);
  return (neg ? '-' : '') + whole + (decimals ? '.' + frac : '');
}

export type MoneyValue = { amountMinor: string; currencyCode: string } | null;
export type CurrencyInputProps = {
  value: MoneyValue;
  onValueChange: (v: MoneyValue) => void;
  /** Currency used while the value is empty. */
  defaultCurrency?: string;
  currencies?: string[];
  decimals?: number;
  id?: string;
  disabled?: boolean;
  'aria-label'?: string;
};

/** Matches the API money shape `{ amountMinor: string, currencyCode }`. */
export function CurrencyInput({ value, onValueChange, defaultCurrency = 'NGN', currencies, decimals = 2, id, disabled, ...rest }: CurrencyInputProps) {
  const code = value?.currencyCode ?? defaultCurrency;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value ? formatMinor(value.amountMinor, decimals) : '');
  return (
    <div className="flex gap-1">
      {currencies && currencies.length > 1 ? (
        <Select
          aria-label="Currency"
          className="w-20 shrink-0"
          value={code}
          disabled={disabled}
          options={currencies.map((c) => ({ value: c, label: c }))}
          onValueChange={(c) => onValueChange(value ? { ...value, currencyCode: c } : null)}
        />
      ) : (
        <span className="flex h-[var(--k-ctl-h)] items-center rounded-[var(--k-ctl-r)] border border-ring-control bg-surface-sunken px-3 text-sm text-slate-strong">{code}</span>
      )}
      <Input
        id={id}
        disabled={disabled}
        aria-label={rest['aria-label']}
        inputMode="decimal"
        className="flex-1 tabular-nums"
        value={shown}
        onFocus={() => setDraft(value ? formatMinor(value.amountMinor, decimals).replace(/,/g, '') : '')}
        onChange={(e) => {
          setDraft(e.target.value);
          const m = parseMinor(e.target.value, decimals);
          onValueChange(m === null ? null : { amountMinor: m, currencyCode: code });
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  );
}

/* ---------- Phone ---------- */
export type Country = { iso: string; name: string; dial: string };
export const COUNTRIES: Country[] = [
  { iso: 'NG', name: 'Nigeria', dial: '234' }, { iso: 'GH', name: 'Ghana', dial: '233' }, { iso: 'KE', name: 'Kenya', dial: '254' },
  { iso: 'ZA', name: 'South Africa', dial: '27' }, { iso: 'EG', name: 'Egypt', dial: '20' }, { iso: 'ET', name: 'Ethiopia', dial: '251' },
  { iso: 'TZ', name: 'Tanzania', dial: '255' }, { iso: 'UG', name: 'Uganda', dial: '256' }, { iso: 'RW', name: 'Rwanda', dial: '250' },
  { iso: 'SN', name: 'Senegal', dial: '221' }, { iso: 'CI', name: "Cote d'Ivoire", dial: '225' }, { iso: 'CM', name: 'Cameroon', dial: '237' },
  { iso: 'NE', name: 'Niger', dial: '227' }, { iso: 'BJ', name: 'Benin', dial: '229' }, { iso: 'TG', name: 'Togo', dial: '228' },
  { iso: 'ML', name: 'Mali', dial: '223' }, { iso: 'MA', name: 'Morocco', dial: '212' }, { iso: 'DZ', name: 'Algeria', dial: '213' },
  { iso: 'GB', name: 'United Kingdom', dial: '44' }, { iso: 'FR', name: 'France', dial: '33' }, { iso: 'DE', name: 'Germany', dial: '49' },
  { iso: 'US', name: 'United States', dial: '1' }, { iso: 'CA', name: 'Canada', dial: '1' }, { iso: 'AE', name: 'United Arab Emirates', dial: '971' },
  { iso: 'IN', name: 'India', dial: '91' }, { iso: 'CN', name: 'China', dial: '86' }, { iso: 'BR', name: 'Brazil', dial: '55' },
];

const flag = (iso: string) => String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

/** Find the country whose dial code prefixes an E.164 number (longest match wins). */
export function countryForE164(e164: string): Country | undefined {
  const digits = e164.replace(/\D/g, '');
  return [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial));
}

/** National digits -> E.164. A leading trunk "0" is dropped. */
export function toE164(country: Country, national: string): string {
  const d = national.replace(/\D/g, '').replace(/^0+/, '');
  return d ? `+${country.dial}${d}` : '';
}

export type PhoneInputProps = {
  /** E.164 string ("+2348012345678") or "". */
  value: string;
  onValueChange: (e164: string) => void;
  defaultCountry?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
};

export function PhoneInput({ value, onValueChange, defaultCountry = 'NG', id, disabled, className }: PhoneInputProps) {
  const [picked, setPicked] = useState(defaultCountry);
  const detected = value ? countryForE164(value) : undefined;
  const country = detected ?? COUNTRIES.find((c) => c.iso === picked) ?? COUNTRIES[0]!;
  const national = value ? value.replace(/\D/g, '').slice(country.dial.length) : '';
  return (
    <div className={cn('flex gap-1', className)}>
      <Select
        aria-label="Country"
        className="w-24 shrink-0"
        value={country.iso}
        disabled={disabled}
        options={COUNTRIES.map((c) => ({ value: c.iso, label: `${flag(c.iso)} +${c.dial} ${c.name}` }))}
        triggerLabel={(o) => `${o.value} +${COUNTRIES.find((c) => c.iso === o.value)?.dial}`}
        onValueChange={(iso) => {
          setPicked(iso);
          const c = COUNTRIES.find((x) => x.iso === iso)!;
          onValueChange(toE164(c, national));
        }}
      />
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        className="flex-1"
        disabled={disabled}
        value={national}
        placeholder="801 234 5678"
        onChange={(e) => onValueChange(toE164(country, e.target.value))}
      />
    </div>
  );
}
