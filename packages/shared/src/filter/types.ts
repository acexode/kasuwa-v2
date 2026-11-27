export const FILTER_OPS = [
  'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'contains', 'notContains', 'startsWith',
  'isEmpty', 'isNotEmpty', 'between', 'relative',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const RELATIVE_UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type RelativeUnit = (typeof RELATIVE_UNITS)[number];

/** `this` = the current calendar unit; `past`/`next` = the last/next `amount` units, anchored at now. */
export type RelativeValue = { direction: 'past' | 'next' | 'this'; unit: RelativeUnit; amount?: number };

export type FieldCondition = { [op in FilterOp]?: unknown };

/**
 * Filter DSL. Keys `and`/`or`/`not` combine filters; any other key is a field path
 * (composite sub-fields use dots: `name.firstName`). Several keys on one object are AND-ed.
 */
export type Filter =
  | { and?: Filter[]; or?: Filter[]; not?: Filter }
  | { [fieldPath: string]: FieldCondition | Filter[] | Filter | undefined };

export const FILTER_KEYWORDS = ['and', 'or', 'not'] as const;
export const MAX_FILTER_DEPTH = 8;
