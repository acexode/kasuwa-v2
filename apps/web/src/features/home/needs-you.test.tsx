import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Toaster } from '@kasuwa/ui';
import { renderApp } from '@/test/render';
import { NeedsYou, type NeedsActions } from './needs-you';
import type { NeedItem } from './today-model';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const item: NeedItem = { id: 'a', tone: 'risk', kind: 'task', title: 'Send the revised price', reason: 'Was due at 09:00.', at: 1 };
const actions = (): NeedsActions => ({ done: vi.fn(), undo: vi.fn(), snooze: vi.fn() });
const show = (a: NeedsActions) => renderApp(<><NeedsYou items={[item]} actions={a} empty={<span>clear</span>} /><Toaster /></>);
const row = () => document.querySelector<HTMLElement>('[data-need-row]')!;

const swipe = (el: HTMLElement, from: number, to: number, dy = 0) => {
  fireEvent.touchStart(el, { touches: [{ clientX: from, clientY: 100 }] });
  fireEvent.touchMove(el, { touches: [{ clientX: to, clientY: 100 + dy }] });
};

describe('NeedsYou swipe on a phone', () => {
  it('shows the Done reveal while swiping right and completes past the threshold', async () => {
    const a = actions();
    show(a);
    swipe(row(), 10, 110);
    expect(row().style.transform).toBe('translateX(100px)');
    // the reveal sits behind the row: "Done" label with the jade background
    expect(document.querySelector('[aria-hidden].bg-jade')?.textContent).toContain('Done');
    fireEvent.touchEnd(row());
    expect(row().style.transform).toBe('');
    await waitFor(() => expect(a.done).toHaveBeenCalledWith(item), { timeout: 3000 });
    expect(a.snooze).not.toHaveBeenCalled();
  });

  it('opens the snooze choices when swiped left past the threshold', async () => {
    const a = actions();
    show(a);
    swipe(row(), 200, 100);
    expect(row().style.transform).toBe('translateX(-100px)');
    expect(document.querySelector('[aria-hidden].bg-seg-track')?.textContent).toContain('Snooze');
    fireEvent.touchEnd(row());
    const menu = await screen.findByRole('menu', { name: 'Snooze' });
    expect(menu).toBeTruthy();
    expect(a.done).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /Tomorrow morning/ })); });
    expect(a.snooze).toHaveBeenCalledWith(item, expect.objectContaining({ id: 'tomorrow' }));
  });

  it('springs back and does nothing when the swipe is short of the threshold', async () => {
    const a = actions();
    show(a);
    swipe(row(), 10, 60);
    expect(row().style.transform).toBe('translateX(50px)');
    fireEvent.touchEnd(row());
    expect(row().style.transform).toBe('');
    expect(screen.queryByRole('menu')).toBeNull();
    await new Promise((r) => setTimeout(r, 900));
    expect(a.done).not.toHaveBeenCalled();
    expect(a.snooze).not.toHaveBeenCalled();
  });

  it('treats a mostly vertical drag as scrolling, not a swipe', async () => {
    const a = actions();
    show(a);
    swipe(row(), 10, 120, 200);
    expect(row().style.transform).toBe('');
    fireEvent.touchEnd(row());
    await new Promise((r) => setTimeout(r, 900));
    expect(a.done).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('caps the drag so the row cannot leave the screen', () => {
    show(actions());
    swipe(row(), 0, 400);
    expect(row().style.transform).toBe('translateX(140px)');
  });
});
