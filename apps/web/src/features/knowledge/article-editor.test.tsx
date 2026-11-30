import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import knowledge from '../../../messages/en/knowledge.json';
import service from '../../../messages/en/service.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { ArticleEditor, type Article } from './article-editor';
import { BodyEditor, roundTripMarkdown } from './body-editor';
import { applyFormat, MarkdownView, parseBlocks } from './markdown';
import { reviewChecks } from './article-editor';
import { videoEmbed } from './video-embed';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, knowledge, service };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('markdown helpers', () => {
  it('wraps a selection and prefixes lines', () => {
    expect(applyFormat('make it loud', 8, 12, 'bold')).toEqual({ text: 'make it **loud**', start: 10, end: 14 });
    expect(applyFormat('one\ntwo', 0, 7, 'ul').text).toBe('- one\n- two');
    expect(applyFormat('one\ntwo', 0, 7, 'ol').text).toBe('1. one\n2. two');
    expect(applyFormat('## Title', 0, 0, 'h2').text).toBe('## Title');
    expect(applyFormat('Title', 0, 0, 'h3').text).toBe('### Title');
  });

  it('parses headings, lists and paragraphs', () => {
    expect(parseBlocks('# A\n\ntext one\ntext two\n\n- x\n- y\n\n1. a')).toEqual([
      { kind: 'h', level: 1, text: 'A' }, { kind: 'p', text: 'text one text two' }, { kind: 'ul', items: ['x', 'y'] }, { kind: 'ol', items: ['a'] },
    ]);
  });

  it('renders emphasis and only safe links', () => {
    render(<MarkdownView source={'**bold** and [ok](https://a.test) and [bad](javascript:alert(1))'} />);
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByRole('link', { name: 'ok' }).getAttribute('href')).toBe('https://a.test');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
  });
});

const article: Article = {
  id: 'a1', title: 'Reset your PIN', summary: 'Steps to reset', body: '## Steps\n\n1. Dial the code', status: 'draft', visibility: 'public', locale: 'en', version: 2, reviewNote: null,
  viewCount: 120, helpfulYes: 9, helpfulNo: 1, updatedAt: '2026-11-28T10:00:00Z', categoryId: 'c1', createdBy: { name: 'Demo Admin' },
};

describe('article editor', () => {
  it('shows the facts, linked tickets and versions, and previews the formatted text', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/knowledge/articles/a1/versions', () => HttpResponse.json({ data: [{ version: 2, note: 'Edited', createdAt: '2026-11-28T10:00:00Z' }, { version: 1, note: 'Created', createdAt: '2026-11-20T10:00:00Z' }] })),
      http.get('/api/v1/knowledge/categories', () => HttpResponse.json({ data: [{ id: 'c1', name: 'Devices' }] })),
      http.get('/api/v1/knowledge/articles/a1/translations', () => HttpResponse.json({ data: [{ id: 'a1', locale: 'en', status: 'draft', title: 'Reset your PIN' }, { id: 'a2', locale: 'fr', status: 'draft', title: 'Réinitialiser' }] })),
      http.get('/api/v1/knowledge/articles/a1/tickets', () => HttpResponse.json({ data: [{ id: 't1', number: 18, subject: 'Slow data', status: 'open' }] })),
    );
    renderApp(<ArticleEditor article={article} onClose={() => {}} />, { msgs });
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Steps' })).toBeTruthy());
    expect(screen.getByText('Dial the code')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Preview' })).toBeNull();
    expect(screen.queryByText(/##/)).toBeNull();
  });

  it('shows bold, active states and markdown output while editing', async () => {
    server.use(noRefresh);
    let body = '';
    renderApp(<BodyEditor value={'Hello world'} onChange={(m) => { body = m; }} ariaLabel="Body" placeholder="Start" />, { msgs });
    const box = await screen.findByRole('textbox', { name: 'Body' });
    (box as unknown as { editor: Editor }).editor.commands.selectAll();
    await userEvent.click(screen.getByRole('button', { name: /^Bold/ }));
    await waitFor(() => expect(body).toBe('**Hello world**'));
    expect(screen.getByRole('button', { name: /^Bold/ }).getAttribute('aria-pressed')).toBe('true');
    expect(box.querySelector('strong')?.textContent).toBe('Hello world');
  });

  it('shows performance, tickets and history once published', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/knowledge/articles/a1/versions', () => HttpResponse.json({ data: [{ version: 2, note: 'Edited', createdAt: '2026-11-28T10:00:00Z' }] })),
      http.get('/api/v1/knowledge/articles/a1/tickets', () => HttpResponse.json({ data: [{ id: 't1', number: 18, subject: 'Slow data', status: 'open' }] })),
    );
    renderApp(<ArticleEditor article={{ ...article, status: 'published' }} onClose={() => {}} />, { msgs });
    expect(await screen.findByText('TK-18 · Slow data')).toBeTruthy();
    expect(screen.getByText('Version history')).toBeTruthy();
    expect(screen.getAllByText('90% found this helpful').length).toBe(1);
  });

  it('keeps Submit for review off until the checklist is met, and shows the placeholder card for drafts', async () => {
    server.use(noRefresh);
    renderApp(<ArticleEditor article={article} onClose={() => {}} />, { msgs });
    expect((screen.getByRole('button', { name: 'Submit for review' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Facts checked against sources')).toBeTruthy();
    expect(screen.getByText(/appear here once the article is published/)).toBeTruthy();
  });

  it('shows a muted note instead of a bare dash when nothing is rated', async () => {
    server.use(noRefresh);
    renderApp(<ArticleEditor article={{ ...article, status: 'published', helpfulYes: 0, helpfulNo: 0 }} onClose={() => {}} />, { msgs });
    expect((await screen.findAllByText('No ratings yet')).length).toBeGreaterThan(0);
  });
});

describe('markdown round trip through the editor', () => {
  const cases: [string, string][] = [
    ['heading', '## Steps'],
    ['h1 and h3', '# One\n\n### Three'],
    ['paragraphs', 'First paragraph.\n\nSecond paragraph.'],
    ['bold and italic', 'A **bold** and *italic* word.'],
    ['inline code', 'Run `ping` now.'],
    ['code block', '```\nline one\nline two\n```'],
    ['bullet list', '- one\n- two\n- three'],
    ['numbered list', '1. dial\n2. press\n3. wait'],
    ['blockquote', '> Keep this safe.'],
    ['link', 'See [the guide](https://a.test/x) now.'],
    ['warning callout', '> [!WARNING] Keep your old SIM active.'],
    ['note callout', '> [!NOTE] Takes a day.'],
    ['image', '![A SIM](/api/v1/knowledge-images/t/f.png)'],
    ['video', '[video: How to port](https://youtu.be/abc123)'],
    ['mixed', '## Steps\n\n1. Dial **#123#**\n2. Open [menu](/help)\n\n> Note\n\n- a\n- b'],
  ];
  it.each(cases)('is stable for %s', (_name, md) => {
    const once = roundTripMarkdown(md);
    expect(once).toBe(md);
    expect(roundTripMarkdown(once)).toBe(once);
  });
});

describe('tables through the editor', () => {
  it('keeps the rows and settles on padded GFM that no longer changes', () => {
    const once = roundTripMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |').trim();
    expect(once.split('\n').map((l) => l.replace(/\s+/g, ' ').trim())).toEqual(['| a | b |', '| --- | --- |', '| 1 | 2 |']);
    expect(roundTripMarkdown(once).trim()).toBe(once);
  });
});

describe('callouts, images, tables and video in the article view', () => {
  it('renders each block, and only safe image and video sources', () => {
    const md = ['> [!WARNING] Keep the old **SIM** active.', '', '![SIM](/api/v1/knowledge-images/t/f.png)', '', '![bad](javascript:alert(1))', '', '[video: How to port](https://youtu.be/abc123)', '', '| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    const { container } = render(<MarkdownView source={md} />);
    expect(screen.getByRole('note').textContent).toContain('Keep the old SIM active.');
    expect(container.querySelectorAll('img').length).toBe(1);
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/abc123');
    expect(container.querySelectorAll('td').length).toBe(2);
    expect(container.querySelectorAll('th').length).toBe(2);
  });
});

describe('video links and review checks', () => {
  it('embeds known players over https only', () => {
    expect(videoEmbed('https://www.youtube.com/watch?v=xyz')?.kind).toBe('frame');
    expect(videoEmbed('https://vimeo.com/12345')?.kind).toBe('frame');
    expect(videoEmbed('https://x.test/clip.mp4')?.kind).toBe('file');
    expect(videoEmbed('https://x.test/page')?.kind).toBe('link');
    expect(videoEmbed('http://youtu.be/abc')).toBeNull();
    expect(videoEmbed('javascript:alert(1)')).toBeNull();
  });
  it('needs title and summary, collection, a heading, the facts tick and a reviewer', () => {
    const base = { title: 'T', summary: 'S', categoryId: 'c', body: '## H\n\ntext', factsChecked: true, reviewerId: 'm' };
    const met = (a: typeof base) => reviewChecks(a, (k) => k).filter((c) => !c.met).map((c) => c.key);
    expect(met(base)).toEqual([]);
    expect(met({ ...base, summary: ' ', body: 'no heading', factsChecked: false })).toEqual(['title', 'heading', 'facts']);
    expect(met({ ...base, categoryId: '', reviewerId: '' })).toEqual(['collection', 'reviewer']);
  });
});
