/** Metrics of the Relay contact page: values are read from the design markup (36px buttons, 16px cards, 12px/uppercase eyebrows). */
const base = 'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-3 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
export const rpBtn = `${base} h-9 border border-ring-control bg-surface font-medium text-ink hover:bg-surface-hover`;
export const rpBtnPrimary = `${base} h-9 bg-jade font-semibold text-fg-on-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] hover:brightness-110`;
export const rpBtnGhost = `${base} h-9 font-medium text-slate-strong hover:bg-seg-track hover:text-ink`;
export const rpIconBtn = 'relative flex size-9 shrink-0 items-center justify-center rounded-[10px] text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-40';
/** A page card: 16px radius, 1px ring, 20px padding. */
export const rpCard = 'md:rounded-card md:bg-surface md:p-5 md:shadow-[var(--k-shadow-card)]';
