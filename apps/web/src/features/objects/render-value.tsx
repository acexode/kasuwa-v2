import type { ReactNode } from 'react';
import { Tag, TAG_COLORS, type TagColor } from '@kasuwa/ui';
import type { FieldMetadata, Money } from '@/lib/contracts';
import type { useFormat } from '@/lib/preferences';

type Fmt = ReturnType<typeof useFormat>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const asColor = (c?: string): TagColor => ((TAG_COLORS as string[]).includes(c ?? '') ? (c as TagColor) : 'gray');

/**
 * PLACEHOLDER read-only renderer: enough to see real data in the shell. S2 builds the real per-type cell/editor registry.
 */
export function renderValue(field: FieldMetadata, value: unknown, fmt: Fmt): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-fg-subtle">–</span>;
  switch (field.type) {
    case 'FULL_NAME':
      return isObj(value) ? [value.firstName, value.lastName].filter(Boolean).join(' ') : String(value);
    case 'CURRENCY':
      return isObj(value) && typeof value.amountMinor === 'string' ? fmt.money(value as unknown as Money) : String(value);
    case 'NUMBER':
    case 'NUMERIC':
      return typeof value === 'number' || typeof value === 'string' ? fmt.number(Number(value)) : String(value);
    case 'BOOLEAN':
      return value ? '✓' : '–';
    case 'DATE':
      return fmt.date(String(value));
    case 'DATE_TIME':
      return fmt.dateTime(String(value));
    case 'SELECT': {
      const o = field.options?.find((x) => x.value === value);
      return <Tag color={asColor(o?.color)}>{o?.label ?? String(value)}</Tag>;
    }
    case 'MULTI_SELECT':
      return (
        <span className="flex gap-1">
          {(Array.isArray(value) ? value : []).map((v) => {
            const o = field.options?.find((x) => x.value === v);
            return <Tag key={String(v)} color={asColor(o?.color)}>{o?.label ?? String(v)}</Tag>;
          })}
        </span>
      );
    case 'EMAILS':
      return isObj(value) ? String(value.primaryEmail ?? '') : String(value);
    case 'PHONES':
      return isObj(value) ? [value.primaryPhoneCallingCode, value.primaryPhoneNumber].filter(Boolean).join(' ') : String(value);
    case 'LINKS':
      return isObj(value) ? String(value.primaryLinkUrl ?? '') : String(value);
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}
