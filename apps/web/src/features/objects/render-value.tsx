import type { ReactNode } from 'react';
import { FieldDisplay } from '@/features/fields/field-display';
import type { FieldMetadata } from '@/lib/contracts';

/** Compact read-only rendering of a value. Older callers pass a formatter as a third argument; the field system ignores it. */
export function renderValue(field: FieldMetadata, value: unknown, ...legacy: unknown[]): ReactNode {
  void legacy;
  return <FieldDisplay field={field} value={value} mode="compact" />;
}
