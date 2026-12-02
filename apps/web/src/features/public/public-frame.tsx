import type { CSSProperties, ReactNode } from 'react';
import { CardIcon } from '@kasuwa/ui';

/** Two-letter tile for a tenant that has no logo. */
export const initials = (name: string): string => name.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '·';

export function BrandTile({ name, logoUrl, size = 28 }: { name: string; logoUrl?: string | null; size?: number }) {
  if (logoUrl) return <img src={logoUrl} alt="" width={size} height={size} className="flex-none rounded-[7px] object-contain" />;
  return (
    <span aria-hidden className="flex flex-none items-center justify-center rounded-[7px] bg-[var(--t-brand)] font-bold text-[var(--t-brand-ink)]" style={{ width: size, height: size, fontSize: size >= 40 ? 15 : 11 }}>
      {initials(name)}
    </span>
  );
}

export type LegalLinks = { privacyPolicyUrl?: string | null; termsUrl?: string | null; privacyLabel: string; termsLabel: string };

/** The workspace's own policy links (Settings > Legal), when it has set them. Only http(s) addresses are linked. */
export function LegalFooter({ links }: { links?: LegalLinks }) {
  if (!links) return null;
  const safe = (u?: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);
  const items = [[safe(links.privacyPolicyUrl), links.privacyLabel], [safe(links.termsUrl), links.termsLabel]].filter((x): x is [string, string] => !!x[0]);
  if (!items.length) return null;
  return (
    <nav className="flex items-center justify-center gap-3 px-4 pt-3 text-[11.5px] text-slate">
      {items.map(([href, label]) => <a key={label} href={href} target="_blank" rel="noreferrer" className="text-slate underline">{label}</a>)}
    </nav>
  );
}

export function PoweredBy({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5 px-4 pb-[18px] pt-3.5 text-[11.5px] text-slate">
      <span className="inline-flex size-3.5 items-center justify-center rounded-[4px] bg-slate text-surface"><CardIcon size={9} strokeWidth={2.3} aria-hidden /></span>
      {label}
    </div>
  );
}

/** Tenant header bar: brand tile and name on a hairline, as in the customer-facing designs. */
export function PublicHeader({ name, logoUrl, end }: { name: string; logoUrl?: string | null; end?: ReactNode }) {
  return (
    <header className="flex h-14 flex-none items-center gap-2.5 border-b border-ring bg-surface px-4">
      <BrandTile name={name} logoUrl={logoUrl} />
      <span className="text-[15px] font-semibold text-ink">{name}</span>
      {end && <span className="ms-auto flex items-center gap-1">{end}</span>}
    </header>
  );
}

/**
 * Page frame for public pages. On phones the page is the white sheet; from md up it floats as a card on the canvas.
 * `style` carries a portal's brand override.
 */
export function PublicFrame({ children, style, className = '', poweredBy, wide = false, legal }: { children: ReactNode; style?: CSSProperties; className?: string; poweredBy: string; wide?: boolean; legal?: LegalLinks }) {
  return (
    <div className="tenant-theme flex min-h-screen flex-col bg-surface font-sans text-ink md:items-center md:justify-center md:bg-canvas md:p-8" style={style}>
      <main className={`flex w-full flex-1 flex-col bg-surface md:flex-none md:overflow-hidden md:rounded-2xl md:ring-1 md:ring-ring ${wide ? 'md:max-w-[1000px]' : 'md:max-w-[440px]'} ${className}`}>{children}</main>
      <div className="md:mt-3"><LegalFooter links={legal} /><PoweredBy label={poweredBy} /></div>
    </div>
  );
}

/** Shared control classes for the customer-facing forms: 48px fields, tenant-coloured primary action. */
export const publicInput = "h-12 w-full rounded-[10px] border border-[var(--k-ring-control)] bg-surface px-3.5 text-[15px] font-normal text-ink outline-none focus-visible:border-[var(--t-brand)] focus-visible:ring-2 focus-visible:ring-[var(--t-brand-edge)]";
export const publicPrimary = "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--t-brand)] text-[15.5px] font-semibold text-[var(--t-brand-ink)] disabled:opacity-50";
export const publicSecondary = "flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-[var(--k-ring-control)] bg-surface text-[15px] font-semibold text-ink disabled:opacity-50";

/** Legal-footer props from a workspace's branding (booking, e-signature, survey and unsubscribe pages all carry the same shape). */
export function legalOf(w: { privacyPolicyUrl?: string | null; termsUrl?: string | null } | null | undefined, labels: { privacy: string; terms: string }): LegalLinks | undefined {
  return w ? { privacyPolicyUrl: w.privacyPolicyUrl, termsUrl: w.termsUrl, privacyLabel: labels.privacy, termsLabel: labels.terms } : undefined;
}
