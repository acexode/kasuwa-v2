import { describe, expect, it } from 'vitest';
import { looksLikeQuestion, parseQuery } from './command-query';

describe('parseQuery', () => {
  it.each([
    ['>theme', 'commands', 'theme'],
    ['#ade', 'records', 'ade'],
    ['/today', 'goto', 'today'],
    ['?', 'help', ''],
    ['ade', 'all', 'ade'],
    ['a>b', 'all', 'a>b'],
  ])('%s', (input, mode, text) => expect(parseQuery(input)).toEqual({ mode, text }));
});

describe('looksLikeQuestion', () => {
  it('detects question words and a trailing question mark', () => {
    expect(looksLikeQuestion('which deals in lagos close this month?')).toBe(true);
    expect(looksLikeQuestion('how many open tickets')).toBe(true);
    expect(looksLikeQuestion('ade?')).toBe(true);
  });
  it('leaves plain names and short words alone', () => {
    expect(looksLikeQuestion('ade')).toBe(false);
    expect(looksLikeQuestion('Dangote Cement')).toBe(false);
    expect(looksLikeQuestion('who')).toBe(false);
  });
});
