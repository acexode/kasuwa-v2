import type { FieldType } from '../metadata/field-type';
import type { ExprType } from './types';

/** Expression type of a stored field; undefined = not usable in expressions. */
export function exprTypeOfField(type: FieldType, formulaResult?: ExprType): ExprType | undefined {
  switch (type) {
    case 'NUMBER': case 'NUMERIC': case 'RATING': case 'POSITION': case 'DURATION':
      return 'number';
    case 'BOOLEAN': return 'boolean';
    case 'DATE': return 'date';
    case 'DATE_TIME': return 'datetime';
    case 'CURRENCY': return 'money';
    case 'FORMULA': return formulaResult;
    case 'TEXT': case 'SELECT': case 'RICH_TEXT': case 'UUID':
      return 'text';
    default: return undefined;
  }
}
