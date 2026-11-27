import { screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import views from '../../../messages/en/views.json';
import type { FieldMetadata } from '@/lib/contracts';
import { messages, renderApp } from '@/test/render';
import { ListView } from './list-view';
import type { ViewDto } from './model';
import { ViewSwitcher } from './view-switcher';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 400 });
});

const msgs = { ...messages, views };
const view = (id: string, name: string): ViewDto => ({ id, name, type: 'TABLE', visibility: 'SHARED', ownerMemberId: null, sharedWith: null } as unknown as ViewDto);
const field = (apiName: string, label: string): FieldMetadata => ({ id: apiName, apiName, label, type: 'TEXT', isActive: true } as unknown as FieldMetadata);

describe('record index restyle', () => {
  it('marks only the active tab as unsaved when the view is dirty', () => {
    renderApp(<ViewSwitcher object="opportunity" objectId="o" views={[view('a', 'All'), view('b', 'Mine')]} currentId="b" fields={[]} canShare onSelect={() => undefined} dirty />, { msgs });
    expect(screen.getAllByRole('img', { name: 'Unsaved changes' })).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows no unsaved dot on a clean view', () => {
    renderApp(<ViewSwitcher object="opportunity" objectId="o" views={[view('a', 'All')]} currentId="a" fields={[]} canShare onSelect={() => undefined} />, { msgs });
    expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
  });

  it('writes the mobile list as title over a dotted subline', () => {
    const t = field('name', 'Name');
    renderApp(<ListView rows={[{ id: '1', name: 'Fleet tracking', acct: 'Dangote', stage: 'Proposal' } as never]} titleField={t} subFields={[field('acct', 'Account'), field('stage', 'Stage')]} selection={new Set()} onToggle={() => undefined} onOpenRecord={() => undefined} />, { msgs });
    const row = screen.getByText('Fleet tracking').closest('button')!;
    expect(row.textContent).toContain('Dangote');
    expect(row.textContent).toContain('·');
    expect(row.textContent).toContain('Proposal');
  });
});
