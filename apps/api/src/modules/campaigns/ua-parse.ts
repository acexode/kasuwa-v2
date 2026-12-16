export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'unknown';
export type ParsedUa = { deviceType: DeviceType; os: string; client: string; /** The open came through a mail provider's image proxy, so the address (and so location) is the proxy's. */ proxied: boolean };

/**
 * Small rule-based user-agent reader for mail tracking. Email clients are the hard part: Gmail, Yahoo and Apple Mail
 * fetch images through proxies, so the string says little about the person. We label what the string supports and say
 * "Unknown" otherwise rather than guess.
 */
export function parseUserAgent(ua: string | null | undefined): ParsedUa {
  const s = ua ?? '';
  if (!s) return { deviceType: 'unknown', os: 'Unknown', client: 'Unknown', proxied: false };
  const os = /Windows/i.test(s) ? 'Windows' : /iPhone|iPad|iPod|iOS/i.test(s) ? 'iOS' : /Android/i.test(s) ? 'Android' : /Mac OS X|Macintosh/i.test(s) ? 'macOS' : /CrOS/i.test(s) ? 'ChromeOS' : /Linux/i.test(s) ? 'Linux' : 'Unknown';
  const deviceType: DeviceType = /iPad|Tablet/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s)) ? 'tablet' : /iPhone|iPod|Mobile|Android/i.test(s) ? 'mobile' : os === 'Unknown' ? 'unknown' : 'desktop';
  let client = 'Unknown';
  let proxied = false;
  if (/GoogleImageProxy/i.test(s)) { client = 'Gmail'; proxied = true; }
  else if (/YahooMailProxy|Yahoo/i.test(s)) { client = 'Yahoo Mail'; proxied = true; }
  else if (/Outlook|Microsoft Office|ms-office|MSOffice/i.test(s)) client = 'Outlook';
  else if (/Thunderbird/i.test(s)) client = 'Thunderbird';
  else if (/SamsungBrowser|SamsungMail/i.test(s)) client = 'Samsung';
  else if (/Edg\//.test(s)) client = 'Edge (webmail)';
  else if (/Firefox\//.test(s)) client = 'Firefox (webmail)';
  else if (/Chrome\//.test(s)) client = 'Chrome (webmail)';
  else if (isAppleMailUserAgent(s)) client = 'Apple Mail';
  else if (/Safari\//.test(s)) client = 'Safari (webmail)';
  return { deviceType, os, client, proxied };
}

/**
 * Apple Mail (and the proxy Apple uses for Mail Privacy Protection) sends a WebKit user agent without the Safari or
 * Version tokens. The same string comes from a person who really opened the mail and from Apple pre-fetching it, so this
 * only says "Apple Mail": opens from it can be inflated.
 */
export function isAppleMailUserAgent(ua: string | null | undefined): boolean {
  const s = ua ?? '';
  return /AppleWebKit/i.test(s) && /(Macintosh|iPhone|iPad|iPod)/i.test(s) && !/Safari\//.test(s) && !/Version\//.test(s) && !/(Chrome|CriOS|FxiOS|Edg)\//.test(s);
}

export type Tally = { key: string; count: number };

/** Groups (userAgent, count) pairs by a parsed attribute. */
export function tallyBy(rows: { ua: string | null; n: number }[], pick: (p: ParsedUa) => string): Tally[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = pick(parseUserAgent(r.ua));
    m.set(k, (m.get(k) ?? 0) + r.n);
  }
  return [...m].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}
