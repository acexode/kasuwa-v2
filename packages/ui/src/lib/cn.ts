import { clsx, type ClassValue } from 'clsx';

/** Class joiner. We do not merge conflicting Tailwind classes; avoid passing conflicts. */
export const cn = (...v: ClassValue[]) => clsx(v);
