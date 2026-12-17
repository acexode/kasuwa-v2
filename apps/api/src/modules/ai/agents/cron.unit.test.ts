import { describe, expect, it } from 'vitest';
import { isValidCron } from './cron';

describe('isValidCron', () => {
  it('accepts normal schedules', () => {
    for (const e of ['0 9 * * 1-5', '*/15 * * * *', '30 8,17 * * *', '0 0 1 1 0']) expect(isValidCron(e), e).toBe(true);
  });
  it('rejects values outside each field range and malformed items', () => {
    for (const e of ['99 99 * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 7', '*/0 * * * *', '5-2 * * * *', '* * * *', 'a b c d e']) expect(isValidCron(e), e).toBe(false);
  });
});
