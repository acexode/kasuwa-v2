import { describe, expect, it } from 'vitest';
import { applyDynamicBlocks, checkSpam, Design, emptyDesign, hasUnsubscribeLink, htmlToText, newBlock, renderDesign, rulesIn, sanitizeEmailHtml, sanitizeText, starterTemplates, tagUtm, withPreheader, wrapDynamic, type DynamicRule } from './index';

const SEG = '8f1c2a52-0c6a-4a35-9a6a-1c3f6a2f9b11';
const ctx = (data: Record<string, unknown> = {}, segs: string[] = []) => ({ data, segmentIds: new Set(segs) });

describe('renderDesign', () => {
  it('renders email-safe tables with inline styles and no scripts', () => {
    const d = emptyDesign();
    d.blocks = [{ ...newBlock('text'), html: '<p>Hi</p><script>alert(1)</script><a href="javascript:x">bad</a>' }, newBlock('footer')];
    const html = renderDesign(d, { preheader: 'Preview me', title: 'T' });
    expect(html).toContain('<table');
    expect(html).not.toMatch(/<script|javascript:/i);
    expect(html).toContain('data-preheader');
    expect(html).toContain('{{unsubscribeUrl}}');
    expect(hasUnsubscribeLink(html)).toBe(true);
    expect(html).not.toMatch(/display:\s*flex|display:\s*grid/);
  });
  it('validates a round trip through the schema', () => {
    for (const t of starterTemplates()) {
      expect(Design.safeParse(t.design).success, t.id).toBe(true);
      expect(renderDesign(t.design).length).toBeGreaterThan(200);
    }
  });
  it('skips empty images and escapes alt text', () => {
    const d = emptyDesign();
    d.blocks = [{ ...newBlock('image'), src: '' }, { ...newBlock('image'), src: 'https://x.test/a.png', alt: 'a "b" <c>' }];
    const html = renderDesign(d);
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain('alt="a &quot;b&quot; &lt;c&gt;"');
  });
  it('lays columns out as table cells and wraps rules', () => {
    const rule: DynamicRule = { kind: 'segment', segmentId: SEG };
    const d = emptyDesign();
    d.blocks = [{ ...newBlock('columns'), columns: [[newBlock('text')], [{ ...newBlock('button'), rule }]] } as never];
    const html = renderDesign(d);
    expect(html).toContain('class="k-col"');
    expect(rulesIn(html)).toEqual([rule]);
  });
  it('withPreheader replaces an existing preheader', () => {
    const once = withPreheader('<body><p>x</p></body>', 'first words');
    const twice = withPreheader(once, 'second words');
    expect(twice).toContain('second words');
    expect(twice).not.toContain('first words');
    expect(withPreheader(twice, '')).not.toContain('data-preheader');
  });
});

describe('sanitizers', () => {
  it('keeps formatting and drops handlers and unsafe links', () => {
    expect(sanitizeText('<p onclick="x()">a <b>b</b></p><a href="https://ok.test/?a=1&b=2" target="_blank">l</a><a href="data:text/html,x">m</a><div>d</div>')).toBe('<p>a <b>b</b></p><a href="https://ok.test/?a=1&amp;b=2">l</a><a>m</a>d');
  });
  it('strips active content from imported HTML but keeps layout', () => {
    const out = sanitizeEmailHtml('<table><tr><td onclick="x()"><a href="javascript:evil()">x</a><form><input></form><script>1</script></td></tr></table>');
    expect(out).not.toMatch(/script|form|onclick|javascript:/i);
    expect(out).toContain('<table>');
  });
});

describe('dynamic blocks', () => {
  const seg = wrapDynamic('<p>VIP</p>', { kind: 'segment', segmentId: SEG });
  const notSeg = wrapDynamic('<p>Not VIP</p>', { kind: 'segment', segmentId: SEG, negate: true });
  const html = `<p>All</p>${seg}${notSeg}${wrapDynamic('<p>Lagos</p>', { kind: 'field', field: 'person.city', op: 'eq', value: 'lagos' })}`;
  it('shows by segment membership', () => {
    expect(applyDynamicBlocks(html, ctx({}, [SEG]))).toBe('<p>All</p><p>VIP</p>');
  });
  it('shows by field rule, case-insensitively, and hides otherwise', () => {
    expect(applyDynamicBlocks(html, ctx({ person: { city: 'Lagos' } }))).toBe('<p>All</p><p>Not VIP</p><p>Lagos</p>');
    expect(applyDynamicBlocks(html, ctx({ person: { city: 'Abuja' } }))).toBe('<p>All</p><p>Not VIP</p>');
  });
  it('supports nesting and fails closed on an unreadable rule', () => {
    const nested = wrapDynamic(`<p>a</p>${wrapDynamic('<p>b</p>', { kind: 'field', field: 'x', op: 'notEmpty' })}`, { kind: 'field', field: 'y', op: 'notEmpty' });
    expect(applyDynamicBlocks(nested, ctx({ y: '1' }))).toBe('<p>a</p>');
    expect(applyDynamicBlocks(nested, ctx({ y: '1', x: '1' }))).toBe('<p>a</p><p>b</p>');
    expect(applyDynamicBlocks(nested, ctx({ x: '1' }))).toBe('');
    expect(applyDynamicBlocks('<!--kasuwa:if:@@@-->secret<!--/kasuwa:if-->tail', ctx())).toBe('tail');
  });
  it('passes plain HTML through untouched', () => {
    expect(applyDynamicBlocks('<p>x</p>', ctx())).toBe('<p>x</p>');
  });
});

describe('htmlToText', () => {
  it('keeps links, lists and paragraphs, and leaves out the preheader', () => {
    const t = htmlToText(withPreheader('<body><h1>Title</h1><p>Hi &amp; welcome <a href="https://a.test/x">our site</a></p><ul><li>One</li><li>Two</li></ul><img src="x" alt="Logo"></body>', 'hidden words'));
    expect(t).toContain('Title');
    expect(t).toContain('Hi & welcome our site (https://a.test/x)');
    expect(t).toContain('- One\n- Two');
    expect(t).toContain('[Logo]');
    expect(t).not.toContain('hidden words');
  });
});

describe('tagUtm', () => {
  const utm = { enabled: true, source: 'kasuwa', medium: 'email', campaign: '' } as const;
  it('tags web links, keeps existing query and fragment, skips others', () => {
    const out = tagUtm('<a href="https://a.test/p?x=1#top">a</a><a href="https://a.test/">b</a><a href="mailto:a@b.c">c</a><a href="https://a.test/unsubscribe/x">u</a><a href="https://a.test/?utm_source=mine">d</a>', utm, 'Black Friday!');
    expect(out).toContain('href="https://a.test/p?x=1&amp;utm_source=kasuwa&amp;utm_medium=email&amp;utm_campaign=black_friday#top"');
    expect(out).toContain('href="https://a.test/?utm_source=kasuwa');
    expect(out).toContain('href="mailto:a@b.c"');
    expect(out).toContain('href="https://a.test/unsubscribe/x"');
    expect(out).toContain('href="https://a.test/?utm_source=mine"');
  });
  it('does nothing when disabled', () => {
    expect(tagUtm('<a href="https://a.test/">a</a>', { ...utm, enabled: false }, 'x')).toBe('<a href="https://a.test/">a</a>');
  });
});

describe('checkSpam', () => {
  const body = '<p>' + 'Hello there, here is our monthly update with plenty of useful words for you to read today. '.repeat(3) + '</p><a href="https://a.test/unsubscribe">Unsubscribe</a>';
  it('passes a plain, well-formed email', () => {
    const r = checkSpam({ subject: 'Your monthly update', html: body, preheader: 'News' });
    expect(r.rating).toBe('good');
    expect(r.score).toBeLessThan(15);
  });
  it('flags a shouty, spammy, image-only email with fix hints', () => {
    const r = checkSpam({ subject: 'FREE MONEY!!! ACT NOW', html: '<img src="x"><a href="http://bit.ly/x">click here</a>' });
    const ids = r.checks.map((c) => c.id);
    expect(r.rating).toBe('bad');
    expect(ids).toEqual(expect.arrayContaining(['subject_caps', 'subject_punct', 'phrases_subject', 'image_heavy', 'alt_missing', 'shortener', 'click_here']));
    expect(r.checks.every((c) => c.fix.length > 0)).toBe(true);
    expect(r.disclaimer).toMatch(/SPF/);
  });
  it('catches mismatched link text and oversize HTML', () => {
    const r = checkSpam({ subject: 'Hi', html: `<a href="https://evil.test/">https://bank.test/login</a>${'x'.repeat(110_000)}` });
    expect(r.checks.map((c) => c.id)).toEqual(expect.arrayContaining(['link_mismatch', 'gmail_clip']));
  });
});

describe('renderBlockFragment', () => {
  it('renders one block as its own table', async () => {
    const { renderBlockFragment, DesignSettings } = await import('./index');
    const html = renderBlockFragment({ ...newBlock('button'), label: 'Go' }, DesignSettings.parse({}));
    expect(html.startsWith('<table')).toBe(true);
    expect(html).toContain('Go');
  });
});
