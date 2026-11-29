import { describe, expect, it } from 'vitest';
import { activityLine, eventTargets } from './follow.service';
import { earliest, isVipTag } from './profile.service';
import { parseSentiment } from '../ai/assist.service';

const A = '0b6b2a1e-6a1e-4a52-9f9a-0b6b2a1e6a1e';
const B = '1c7c3b2f-7b2f-4b63-8fab-1c7c3b2f7b2f';

describe('eventTargets', () => {
  it('uses the event record and the records a call or payment links to', () => {
    expect(eventTargets({ object: 'call', recordId: A, payload: { personId: B, companyId: 'nope' } })).toEqual([{ object: 'call', id: A }, { object: 'person', id: B }]);
  });
  it('drops events without a usable id', () => {
    expect(eventTargets({ object: 'person', recordId: 'x', payload: {} })).toEqual([]);
  });
  it('lists a record once', () => {
    expect(eventTargets({ object: 'person', recordId: A, payload: { personId: A } })).toHaveLength(1);
  });
});

describe('activityLine', () => {
  it('names changed fields but never values, and skips bookkeeping fields', () => {
    expect(activityLine('record.updated', { changedFields: ['updatedAt', 'jobTitle', 'city'] })).toBe('Changed: jobTitle, city');
    expect(activityLine('record.updated', { changedFields: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe('Changed: a, b, c, d +2');
    expect(activityLine('record.updated', {})).toBe('Was updated');
  });
  it('phrases other activity', () => {
    expect(activityLine('call.missed', {})).toBe('Missed call');
    expect(activityLine('something.else', {})).toBe('New activity');
  });
});

describe('profile helpers', () => {
  it('recognises a VIP tag in any case', () => {
    expect(isVipTag(['Lagos', ' VIP '])).toBe(true);
    expect(isVipTag(['vipers'])).toBe(false);
    expect(isVipTag([])).toBe(false);
  });
  it('picks the earliest valid date', () => {
    expect(earliest('2023-01-10', '2019-04-02', null)).toBe('2019-04-02');
    expect(earliest(null, 'garbage')).toBeNull();
  });
});

describe('parseSentiment', () => {
  it('accepts exactly one valid label per interaction', () => {
    expect(parseSentiment('{"labels":["Positive","negative"],"note":" Improving. "}', 2)).toEqual({ labels: ['positive', 'negative'], note: 'Improving.' });
  });
  it('accepts a fenced answer', () => {
    expect(parseSentiment('```json\n{"labels":["neutral"]}\n```', 1)).toEqual({ labels: ['neutral'], note: null });
  });
  it('rejects wrong counts, unknown labels and prose', () => {
    expect(parseSentiment('{"labels":["positive"]}', 2)).toBeNull();
    expect(parseSentiment('{"labels":["happy"]}', 1)).toBeNull();
    expect(parseSentiment('The customer seems happy', 1)).toBeNull();
  });
});
