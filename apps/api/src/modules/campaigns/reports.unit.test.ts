import { describe, expect, it } from 'vitest';
import { annotateHtml, buildClickMap, linksInOrder } from './click-map';
import { enrichEvent } from './event-enrichment';
import { isAppleMailUserAgent, parseUserAgent, tallyBy } from './ua-parse';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const APPLE_MAIL = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('user agent parsing', () => {
  it('reads device, OS and client', () => {
    expect(parseUserAgent('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36')).toMatchObject({ deviceType: 'desktop', os: 'Windows', client: 'Chrome (webmail)' });
    expect(parseUserAgent(IPHONE_SAFARI)).toMatchObject({ deviceType: 'mobile', os: 'iOS', client: 'Safari (webmail)' });
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 13; Pixel Tablet) AppleWebKit/537.36 Chrome/120 Safari/537.36')).toMatchObject({ deviceType: 'tablet', os: 'Android' });
    expect(parseUserAgent('Mozilla/5.0 (Windows NT 5.1; rv:11.0) GoogleImageProxy')).toMatchObject({ client: 'Gmail', proxied: true });
    expect(parseUserAgent('Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0)').client).toBe('Outlook');
  });
  it('says Unknown instead of guessing', () => {
    expect(parseUserAgent(null)).toEqual({ deviceType: 'unknown', os: 'Unknown', client: 'Unknown', proxied: false });
    expect(parseUserAgent('curl-ish').client).toBe('Unknown');
  });
  it('recognises the Apple Mail user agent only when Safari tokens are absent', () => {
    expect(isAppleMailUserAgent(APPLE_MAIL)).toBe(true);
    expect(isAppleMailUserAgent(IPHONE_SAFARI)).toBe(false);
  });
  it('tallies by attribute, largest first', () => {
    expect(tallyBy([{ ua: APPLE_MAIL, n: 3 }, { ua: IPHONE_SAFARI, n: 1 }, { ua: null, n: 2 }], (p) => p.client)).toEqual([
      { key: 'Apple Mail', count: 3 }, { key: 'Unknown', count: 2 }, { key: 'Safari (webmail)', count: 1 },
    ]);
  });
});

describe('geo enrichment', () => {
  it('copies coarse location from edge headers and never an IP', () => {
    const e = enrichEvent({ 'cf-ipcountry': 'ng', 'cf-ipcity': 'Lagos', 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '1.2.3.4' }, 'x', { cityOff: false });
    expect(e).toEqual({ country: 'NG', region: null, city: 'Lagos', isAppleMpp: false });
    expect(JSON.stringify(e)).not.toContain('1.2.3.4');
  });
  it('ignores unknown country codes, drops city when switched off, flags Apple Mail', () => {
    expect(enrichEvent({ 'cf-ipcountry': 'XX', 'cf-ipcity': 'Nowhere' }, null, { cityOff: false })).toMatchObject({ country: null, city: null });
    expect(enrichEvent({ 'x-vercel-ip-country': 'GH', 'x-vercel-ip-city': 'Accra' }, APPLE_MAIL, { cityOff: true })).toEqual({ country: 'GH', region: null, city: null, isAppleMpp: true });
    expect(enrichEvent({}, 'x', { cityOff: false }).country).toBeNull();
  });
});

describe('click map', () => {
  const html = '<a href="https://a.com/x?p=1&amp;q=2">One</a><a href="https://b.com">Two</a><a href="mailto:x@y.com">m</a><a href="https://app.com/unsubscribe/t">u</a><a href="https://a.com/x?p=1&amp;q=2">One again</a>';
  it('lists trackable links once, in order, skipping unsubscribe and non-http', () => {
    expect(linksInOrder(html)).toEqual(['https://a.com/x?p=1&q=2', 'https://b.com']);
  });
  it('shows unclicked links and appends clicked links that left the body', () => {
    const map = buildClickMap(html, [{ url: 'https://a.com/x?p=1&q=2', clicks: 5, uniqueClickers: 4 }, { url: 'https://old.com', clicks: 1, uniqueClickers: 1 }], 100, 5);
    expect(map.map((l) => [l.position, l.uniqueClickers, l.clickRatePct, l.shareOfClickersPct])).toEqual([[1, 4, 4, 80], [2, 0, 0, 0], [3, 1, 1, 20]]);
  });
  it('handles zero delivered without dividing by zero', () => {
    expect(buildClickMap(html, [], 0, 0)[0]).toMatchObject({ clickRatePct: null, shareOfClickersPct: null });
  });
  it('annotates links and strips scripts', () => {
    const out = annotateHtml('<script>alert(1)</script><a href="https://b.com">Two</a>', buildClickMap('<a href="https://b.com">Two</a>', [{ url: 'https://b.com', clicks: 2, uniqueClickers: 2 }], 10, 2));
    expect(out).toContain('#1: 2 clickers (20%)');
    expect(out).not.toContain('<script');
  });
});
