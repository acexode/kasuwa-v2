import { describe, expect, it } from 'vitest';
import { companyNameFromDomain, isPersonalDomain, registrableDomain, splitDisplayName } from '../mail-common/addresses';
import { createSecretBox } from '../mail-common/secret-box';
import { shouldSkipMessage } from './import-filters';
import { mergeFieldsIn, renderMergeFields } from './merge-fields';
import { parseMime, threadSubjectKey } from './parse';
import { stripQuotedHtml, stripQuotedText } from './quoted-history';
import { instrumentHtml, isBotUserAgent } from './tracking-html';

describe('quoted history', () => {
  it('cuts at "On ... wrote:"', () => {
    expect(stripQuotedText('Thanks!\n\nOn Mon, 3 Nov 2026 at 10:00, Ada <ada@x.com> wrote:\n> hello\n> there')).toBe('Thanks!');
  });
  it('handles a wrapped header and Outlook blocks', () => {
    expect(stripQuotedText('Yes.\n\nOn Mon, 3 Nov 2026 at 10:00, Ada Lovelace\n<ada@x.com> wrote:\n> hi')).toBe('Yes.');
    expect(stripQuotedText('Ok\n\nFrom: Bob\nSent: Monday\nTo: me\nSubject: Re: x\n\nold text')).toBe('Ok');
  });
  it('keeps text without quotes and strips html quote containers', () => {
    expect(stripQuotedText('Plain message')).toBe('Plain message');
    expect(stripQuotedHtml('<p>New</p><div class="gmail_quote"><blockquote>old</blockquote></div>')).toBe('<p>New</p>');
  });
});

describe('addresses', () => {
  it('derives registrable domains via the public suffix list', () => {
    expect(registrableDomain('bob@mail.acme.co.uk')).toBe('acme.co.uk');
    expect(registrableDomain('bob@sub.example.com')).toBe('example.com');
    expect(companyNameFromDomain('acme-industries.co.za')).toBe('Acme Industries');
    expect(isPersonalDomain('x@gmail.com')).toBe(true);
    expect(splitDisplayName('Ada Lovelace King', 'a@b.com')).toEqual({ firstName: 'Ada', lastName: 'Lovelace King' });
    expect(splitDisplayName(null, 'ada.lovelace@x.com')).toEqual({ firstName: 'Ada', lastName: 'Lovelace' });
  });
});

describe('import filters', () => {
  const settings = { excludeNonProfessional: true, excludeGroups: true, excludeBulk: true };
  const base = (from: string, to: string[], headers: Record<string, string> = {}) => ({
    from: { email: from, name: null }, to: to.map((email) => ({ email, name: null })), cc: [], headers,
  });
  it('drops bulk, spam, blocked, personal and group counterparties', () => {
    expect(shouldSkipMessage(base('news@acme.com', ['me@my.io'], { 'list-unsubscribe': '<x>' }), ['me@my.io'], settings, [])).toBe('bulk');
    expect(shouldSkipMessage(base('a@acme.com', ['me@my.io']), ['me@my.io'], settings, [], ['SPAM'])).toBe('spam');
    expect(shouldSkipMessage(base('a@acme.com', ['me@my.io']), ['me@my.io'], settings, [{ kind: 'domain', value: 'acme.com' }])).toBe('blocked');
    expect(shouldSkipMessage(base('a@gmail.com', ['me@my.io']), ['me@my.io'], settings, [])).toBe('non_professional');
    expect(shouldSkipMessage(base('support@acme.com', ['me@my.io']), ['me@my.io'], settings, [])).toBe('group');
    expect(shouldSkipMessage(base('ada@acme.com', ['me@my.io']), ['me@my.io'], settings, [])).toBeNull();
  });
  it('keeps a message when any counterparty survives', () => {
    expect(shouldSkipMessage(base('a@gmail.com', ['me@my.io', 'ceo@acme.com']), ['me@my.io'], settings, [])).toBeNull();
  });
});

describe('merge fields', () => {
  it('renders nested fields, fallbacks and escapes html', () => {
    const ctx = { person: { name: { firstName: 'Ada' } }, company: { name: 'A&B' } };
    expect(renderMergeFields('Hi {{person.name.firstName}} / {{ person.name.nick | there }}', ctx)).toBe('Hi Ada / there');
    expect(renderMergeFields('{{company.name}}', ctx, { html: true })).toBe('A&amp;B');
    expect(renderMergeFields('{{nothing.here}}', ctx)).toBe('');
    expect(mergeFieldsIn('{{a.b}} {{ c | x }} {{a.b}}')).toEqual(['a.b', 'c']);
  });
});

describe('tracking html', () => {
  it('rewrites http links, skips unsubscribe/mailto, appends pixel', () => {
    const out = instrumentHtml('<body><a href="https://x.com/a?b=1&amp;c=2">x</a><a href="mailto:a@b.c">m</a><a href="https://k/unsubscribe/t">u</a></body>', {
      trackClicks: true, pixelUrl: 'https://k/o/abc.gif', makeLink: (t) => `https://k/c/${encodeURIComponent(t)}`,
    });
    expect(out).toContain('https://k/c/https%3A%2F%2Fx.com%2Fa%3Fb%3D1%26c%3D2');
    expect(out).toContain('mailto:a@b.c');
    expect(out).toContain('href="https://k/unsubscribe/t"');
    expect(out).toMatch(/<img src="https:\/\/k\/o\/abc.gif"[^>]*\/><\/body>/);
  });
  it('classifies bot user agents', () => {
    expect(isBotUserAgent('GoogleImageProxy')).toBe(true);
    expect(isBotUserAgent(null)).toBe(true);
    expect(isBotUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537')).toBe(false);
  });
});

describe('mime parsing and threading', () => {
  it('parses headers, strips quotes and normalises subjects', async () => {
    const raw = 'From: Ada <ada@acme.com>\r\nTo: me@my.io\r\nSubject: Re: Plan\r\nMessage-ID: <m2@acme.com>\r\nIn-Reply-To: <m1@my.io>\r\nReferences: <m0@x> <m1@my.io>\r\nDate: Mon, 03 Nov 2026 10:00:00 +0000\r\n\r\nSounds good\r\n\r\nOn Sun, Ada wrote:\r\n> earlier\r\n';
    const m = await parseMime(raw, 'p1');
    expect(m.from).toEqual({ email: 'ada@acme.com', name: 'Ada' });
    expect(m.inReplyTo).toBe('m1@my.io');
    expect(m.references).toEqual(['m0@x', 'm1@my.io']);
    expect(m.text).toBe('Sounds good');
    expect(threadSubjectKey(m.subject)).toBe('plan');
  });
});

describe('secret box', () => {
  it('round-trips and rejects tampering', () => {
    const box = createSecretBox(Buffer.alloc(32, 7).toString('base64'));
    const c = box.encrypt('refresh-token');
    expect(c).not.toContain('refresh-token');
    expect(box.decrypt(c)).toBe('refresh-token');
    expect(() => box.decrypt(c.slice(0, -2) + 'AA')).toThrow();
  });
});
