import { describe, expect, it } from 'vitest';
import { pgArray } from '../sales/pg';
import { normaliseSource } from './capture.service';
import { leadConvertedTrigger } from './leads.workflow';

describe('lead helpers', () => {
  it('maps free-form sources onto the picklist', () => {
    expect(normaliseSource('web')).toBe('WEB');
    expect(normaliseSource('Missed Call')).toBe('MISSED_CALL');
    expect(normaliseSource('missed-call')).toBe('MISSED_CALL');
    expect(normaliseSource('tiktok')).toBe('OTHER');
  });

  it('builds quoted Postgres array literals', () => {
    expect(pgArray([])).toBe('{}');
    expect(pgArray(['a', 'b'])).toBe('{"a","b"}');
    expect(pgArray(['say "hi"', 'back\\slash'])).toBe('{"say \\"hi\\"","back\\\\slash"}');
  });

  it('lead.converted trigger filters by source', () => {
    const ev = { type: 'lead.converted', recordId: 'l1', payload: { source: 'WEB', personId: 'p' } };
    expect(leadConvertedTrigger.matches({}, ev, new Date())).toBe(true);
    expect(leadConvertedTrigger.matches({ source: 'WEB' }, ev, new Date())).toBe(true);
    expect(leadConvertedTrigger.matches({ source: 'FORM' }, ev, new Date())).toBe(false);
    expect(leadConvertedTrigger.matches({}, { ...ev, type: 'record.created' }, new Date())).toBe(false);
    expect(leadConvertedTrigger.buildPayload(ev)).toEqual({ leadId: 'l1', source: 'WEB', personId: 'p' });
  });
});
