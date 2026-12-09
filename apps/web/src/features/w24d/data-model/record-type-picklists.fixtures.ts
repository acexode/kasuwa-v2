// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { RecordTypeRow } from './use-record-type-picklists';

/**
 * Two sample record types. `restrictedField` is a real select field of the object being viewed, so the restricted
 * type shows a believable subset of that field's real options.
 */
export const sampleRecordTypes = (restrictedField: string | null, restrictedValues: string[]): RecordTypeRow[] => [
  { id: 'rt-retail', apiName: 'retail', label: 'Retail customers', isActive: true, picklistValues: restrictedField ? { [restrictedField]: restrictedValues } : {} },
  { id: 'rt-wholesale', apiName: 'wholesale', label: 'Wholesale and distributors', isActive: true, picklistValues: {} },
];
