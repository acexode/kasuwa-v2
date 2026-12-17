import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/react';
import { http, HttpResponse } from 'msw';
import './test-polyfills';
import { renderS4 } from '@/features/record-page/test-utils';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import type { RichDoc } from './api';
import { FilesWidget, formatBytes, previewKind } from './files-widget';
import { groupTasks } from './my-tasks-page';
import { filterSlash, resolveImageUrls, RichEditor } from './rich-editor';
import { TasksWidget, isOverdue } from './tasks-widget';
import { diffSummary, entryKind } from './timeline-widget';
import { uploadFile, UploadError } from './upload';
import type { Task } from './api';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const widget = { id: 'w', type: 'TASKS', title: '', config: {}, grid: { x: 0, y: 0, w: 12, h: 4 }, position: 0 } as const;
const wprops = { widget, object: 'company', objectMeta: { fields: [] } as never, recordId: 'rec-1', record: { id: 'rec-1' } };

describe('pure helpers', () => {
  it('filters slash commands by label and keywords', () => {
    const cmds = [{ id: 'h1', label: 'Heading 1', keywords: 'title' }, { id: 'ul', label: 'Bullet list', keywords: 'bullets' }];
    expect(filterSlash(cmds, '').length).toBe(2);
    expect(filterSlash(cmds, 'head').map((c) => c.id)).toEqual(['h1']);
    expect(filterSlash(cmds, 'bullets').map((c) => c.id)).toEqual(['ul']);
  });

  it('re-signs file images and tolerates failures', async () => {
    const doc: RichDoc = { type: 'doc', content: [
      { type: 'image', attrs: { src: 'old', fileId: 'f1' } },
      { type: 'image', attrs: { src: 'old2', fileId: 'f2' } },
      { type: 'paragraph', content: [{ type: 'text', text: 'x' }] },
    ] };
    const out = await resolveImageUrls(doc, async (id) => { if (id === 'f2') throw new Error('gone'); return `signed-${id}`; });
    expect(out!.content![0]!.attrs!.src).toBe('signed-f1');
    expect(out!.content![1]!.attrs!.src).toBe('old2');
    expect(doc.content![0]!.attrs!.src).toBe('old'); // input untouched
  });

  it('groups tasks for the my-tasks page', () => {
    const now = new Date('2026-06-10T12:00:00Z');
    const mk = (id: string, status: Task['status'], dueAt: string | null) => ({ id, status, dueAt }) as Task;
    const groups = groupTasks([
      mk('late', 'TODO', '2026-06-01T00:00:00Z'), mk('today', 'TODO', '2026-06-10T18:00:00Z'), mk('soon', 'TODO', '2026-06-20T00:00:00Z'),
      mk('none', 'IN_PROGRESS', null), mk('done', 'DONE', '2026-06-01T00:00:00Z'),
    ], now);
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([['overdue', ['late']], ['today', ['today']], ['upcoming', ['soon']], ['noDate', ['none']], ['done', ['done']]]);
    expect(isOverdue({ status: 'TODO', dueAt: '2020-01-01T00:00:00Z' })).toBe(true);
    expect(isOverdue({ status: 'DONE', dueAt: '2020-01-01T00:00:00Z' })).toBe(false);
  });

  it('classifies timeline entries and summarises diffs', () => {
    expect(['company.created', 'person.updated', 'linked-note.created', 'comment.added', 'email.received'].map(entryKind)).toEqual(['created', 'updated', 'linked', 'comment', 'other']);
    expect(diffSummary({ properties: { diff: { stage: { before: 'NEW', after: 'WON' }, amount: { before: null, after: 5 } } } })).toBe('stage: NEW → WON, amount: – → 5');
    expect(diffSummary({ properties: null })).toBe('');
    const fields = [
      { apiName: 'preferredLanguage', label: 'Preferred language', options: [{ value: 'yo', label: 'Yorùbá' }] },
      { apiName: 'address', label: 'Address', options: null },
    ] as unknown as Parameters<typeof diffSummary>[2];
    expect(diffSummary({ properties: { diff: {
      preferredLanguage: { before: null, after: 'yo' },
      address: { before: null, after: { lga: 'Ikeja LGA', city: 'Lagos', street1: '14 Allen Avenue' } },
    } } }, 3, fields)).toBe('Preferred language: – → Yorùbá, Address: – → 14 Allen Avenue, Lagos, Ikeja LGA');
  });

  it('formats sizes and picks preview kinds', () => {
    expect([formatBytes(10), formatBytes(2048), formatBytes(3 * 1024 * 1024)]).toEqual(['10 B', '2.0 KB', '3.0 MB']);
    expect(['image/png', 'application/pdf', 'audio/mpeg', 'video/mp4', 'text/csv', 'application/zip'].map(previewKind)).toEqual(['image', 'pdf', 'audio', 'video', 'text', null]);
  });
});

describe('RichEditor', () => {
  beforeEach(() => server.use(http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }))));

  async function mount(props: Partial<React.ComponentProps<typeof RichEditor>> = {}) {
    let editor!: Editor;
    const onChange = vi.fn();
    renderS4(<RichEditor value={null} onChange={onChange} ariaLabel="Body" onEditorReady={(e) => (editor = e)} {...props} />);
    await screen.findByRole('textbox', { name: 'Body' });
    await waitFor(() => expect(editor).toBeTruthy());
    return { editor, onChange };
  }
  const lastDoc = (fn: ReturnType<typeof vi.fn>) => JSON.stringify(fn.mock.calls.at(-1)?.[0]);

  it('renders initial content, reports edits as tiptap JSON and offers a formatting toolbar', async () => {
    const doc: RichDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] };
    const { editor, onChange } = await mount({ value: doc });
    expect(screen.getByRole('textbox', { name: 'Body' })).toHaveTextContent('Hello');
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    act(() => void editor.chain().focus('end').insertContent(' world').run());
    await waitFor(() => expect(lastDoc(onChange)).toContain('Hello world'));
  });

  it('toolbar buttons format the selection', async () => {
    const { editor, onChange } = await mount();
    act(() => void editor.chain().focus().insertContent('text').selectAll().run());
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }));
    await waitFor(() => expect(lastDoc(onChange)).toContain('"type":"bold"'));
  });

  it('is read-only without a toolbar when not editable', async () => {
    const doc: RichDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Frozen' }] }] };
    renderS4(<RichEditor value={doc} editable={false} ariaLabel="Body" />);
    expect(await screen.findByText('Frozen')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
  });

  it('offers members for @ and inserts a mention node carrying the member id', async () => {
    const { editor, onChange } = await mount({ searchMembersFn: async () => [{ id: 'm-1', name: 'Ada Obi', email: 'ada@x.test' }] });
    act(() => void editor.chain().focus().insertContent('Hi @a').run());
    const option = await screen.findByRole('option', { name: /Ada Obi/ });
    await userEvent.click(option);
    await waitFor(() => expect(lastDoc(onChange)).toContain('"id":"m-1"'));
    expect(lastDoc(onChange)).toContain('"label":"Ada Obi"');
  });

  it('opens the slash menu and applies a command', async () => {
    const { editor, onChange } = await mount();
    act(() => void editor.chain().focus().insertContent('/bull').run());
    await userEvent.click(await screen.findByRole('option', { name: /Bullet list/ }));
    await waitFor(() => expect(lastDoc(onChange)).toContain('bulletList'));
    expect(lastDoc(onChange)).not.toContain('/bull');
  });
});

describe('uploadFile (resumable)', () => {
  beforeEach(() => { setTenant('acme'); setAccessToken('tok'); });
  afterEach(() => { setTenant(null); setAccessToken(null); });

  type Call = { method: string; url: string; offset?: string };
  function fakeServer(opts: { failFirstPut?: boolean; total: number }) {
    const calls: Call[] = [];
    let received = 0;
    let failed = false;
    const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status, headers: { 'Content-Type': 'application/json' } });
    const session = () => ({ id: 's1', received, totalSize: opts.total, status: received >= opts.total ? 'complete' : 'open', fileId: received >= opts.total ? 'file-1' : null });
    const impl = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const offset = (init?.headers as Record<string, string> | undefined)?.['Upload-Offset'];
      calls.push({ method, url, offset });
      if (method === 'POST') return json(session(), 201);
      if (method === 'GET') return json(session());
      const size = (init!.body as Blob).size;
      if (opts.failFirstPut && !failed) {
        failed = true;
        received += size; // the chunk landed, but the response was lost
        throw new TypeError('network down');
      }
      if (Number(offset) !== received) return json({ message: 'Offset mismatch' }, 409);
      received += size;
      return json(session());
    }) as typeof fetch;
    return { impl, calls };
  }

  it('uploads in chunks with progress', async () => {
    const f = new File(['0123456789'], 'a.txt', { type: 'text/plain' });
    const { impl, calls } = fakeServer({ total: 10 });
    const progress: number[] = [];
    const r = await uploadFile(f, { chunkSize: 4, fetchImpl: impl, onProgress: (n) => progress.push(n) });
    expect(r.fileId).toBe('file-1');
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.offset)).toEqual(['0', '4', '8']);
    expect(progress).toEqual([0, 4, 8, 10]);
  });

  it('resumes from the server offset after a lost response instead of re-sending', async () => {
    const f = new File(['0123456789'], 'a.txt', { type: 'text/plain' });
    const { impl, calls } = fakeServer({ total: 10, failFirstPut: true });
    const r = await uploadFile(f, { chunkSize: 4, fetchImpl: impl });
    expect(r.fileId).toBe('file-1');
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.offset)).toEqual(['0', '4', '8']);
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1); // one re-sync
  });

  it('surfaces client errors with the session id so the UI can offer a retry', async () => {
    const f = new File(['x'], 'a.txt', { type: 'text/plain' });
    const impl = (async (_u: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ data: { id: 's9', received: 0, totalSize: 1, status: 'open', fileId: null } }), { status: 201 });
      return new Response(JSON.stringify({ detail: 'File type not allowed' }), { status: 400 });
    }) as typeof fetch;
    await expect(uploadFile(f, { fetchImpl: impl })).rejects.toMatchObject({ name: 'UploadError', status: 400, sessionId: 's9', message: 'File type not allowed' });
    void UploadError;
  });
});

describe('FilesWidget', () => {
  it('lists files and uploads a chosen file with a progress bar', async () => {
    let listed = [] as { id: string; name: string; mimeType: string; size: number; createdAt: string; attachmentId: string | null }[];
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/files', () => HttpResponse.json({ data: listed })),
      http.post('/api/v1/uploads', () => HttpResponse.json({ data: { id: 's1', received: 0, totalSize: 5, status: 'open', fileId: null } }, { status: 201 })),
      http.put('/api/v1/uploads/s1', () => {
        listed = [{ id: 'f1', name: 'hello.txt', mimeType: 'text/plain', size: 5, createdAt: '2026-01-01T00:00:00Z', attachmentId: 'a1' }];
        return HttpResponse.json({ data: { id: 's1', received: 5, totalSize: 5, status: 'complete', fileId: 'f1' } });
      }),
    );
    renderS4(<FilesWidget {...wprops} widget={{ ...widget, type: 'FILES' }} />);
    expect(await screen.findByText('No files yet')).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText('Choose files'), new File(['hello'], 'hello.txt', { type: 'text/plain' }));
    expect(await screen.findByText('hello.txt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview hello.txt' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('pending-upload')).not.toBeInTheDocument());
  });
});

describe('TasksWidget', () => {
  it('creates a task with a reminder offset and toggles status', async () => {
    const created: unknown[] = [];
    const patched: unknown[] = [];
    let tasks: Task[] = [{ id: 't1', title: 'Call back', body: null, dueAt: null, status: 'TODO', assigneeId: null, targets: [], reminders: [], createdAt: '2026-01-01T00:00:00Z' }];
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/tasks', () => HttpResponse.json({ data: tasks })),
      http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Ada', email: 'a@x' }] })),
      http.post('/api/v1/tasks', async ({ request }) => { created.push(await request.json()); return HttpResponse.json({ data: tasks[0] }, { status: 201 }); }),
      http.patch('/api/v1/tasks/t1', async ({ request }) => { patched.push(await request.json()); tasks = [{ ...tasks[0]!, status: 'DONE' }]; return HttpResponse.json({ data: tasks[0] }); }),
    );
    renderS4(<TasksWidget {...wprops} />);
    expect(await screen.findByText('Call back')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Task'), 'Send quote');
    await userEvent.click(screen.getByLabelText('Due'));
    await userEvent.click(await screen.findByRole('gridcell', { current: 'date' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    await waitFor(() => expect(created).toHaveLength(1));
    const body = created[0] as { title: string; targets: unknown[]; dueAt: string };
    expect(body.title).toBe('Send quote');
    expect(body.targets).toEqual([{ object: 'company', id: 'rec-1' }]);
    const d = new Date(body.dueAt);
    const now = new Date();
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([now.getFullYear(), now.getMonth(), now.getDate(), 9]);

    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark Call back as done' }));
    await waitFor(() => expect(patched).toEqual([{ status: 'DONE' }]));
    await act(async () => undefined);
  });
});
