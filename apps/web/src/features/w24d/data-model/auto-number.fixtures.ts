// W24-D phase 1 sample data, replaced by the API in phase 2.
import type { AutoNumberField } from './use-auto-number';

/** Auto-number fields already on the object (read from the object's fields, settings.autoNumber, in phase 2). */
export const SAMPLE_AUTO_NUMBERS: AutoNumberField[] = [
  { id: 'f-an-1', apiName: 'jobNumber', label: 'Job number', settings: { autoNumber: { prefix: 'JOB-', padding: 5, start: 1 }, readOnly: true } },
];
