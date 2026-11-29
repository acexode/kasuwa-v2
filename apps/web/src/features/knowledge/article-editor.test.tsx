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
    expect(await screen.findByText('TK-18 · Slow data')).toBeTruthy();
    expect(screen.getByText('Version history')).toBeTruthy();
    expect(screen.getByText('Demo Admin')).toBeTruthy();
    expect(screen.getAllByText('90% found this helpful').length).toBe(2);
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

  it('shows a muted note instead of a bare dash when nothing is rated', async () => {
    server.use(noRefresh);
    renderApp(<ArticleEditor article={{ ...article, helpfulYes: 0, helpfulNo: 0 }} onClose={() => {}} />, { msgs });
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
    ['mixed', '## Steps\n\n1. Dial **#123#**\n2. Open [menu](/help)\n\n> Note\n\n- a\n- b'],
  ];
  it.each(cases)('is stable for %s', (_name, md) => {
    const once = roundTripMarkdown(md);
    expect(once).toBe(md);
    expect(roundTripMarkdown(once)).toBe(once);
  });
});
