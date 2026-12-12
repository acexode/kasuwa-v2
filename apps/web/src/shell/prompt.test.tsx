import { render as rtl, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import common from '../../messages/en/common.json';
import { ConfirmProvider, usePrompt } from './confirm';

const render = (ui: ReactElement) => rtl(<NextIntlClientProvider locale="en" messages={{ common }}><ConfirmProvider>{ui}</ConfirmProvider></NextIntlClientProvider>);

function Harness({ optional = false, onDone }: { optional?: boolean; onDone: (v: string | null) => void }) {
  const prompt = usePrompt();
  return <button type="button" onClick={async () => onDone(await prompt({ title: 'Name it', label: 'Name', confirmLabel: 'Create', optional }))}>open</button>;
}

describe('in-app prompt', () => {
  it('resolves with the trimmed text', async () => {
    let got: string | null | undefined;
    render(<Harness onDone={(v) => { got = v; }} />);
    await userEvent.click(screen.getByRole('button', { name: 'open' }));
    const ok = await screen.findByRole('button', { name: 'Create' });
    expect(ok).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Name'), '  Lagos  ');
    await userEvent.click(ok);
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toBe('Lagos');
  });

  it('resolves null when cancelled, and empty text only when optional', async () => {
    let got: string | null | undefined;
    const { unmount } = render(<Harness onDone={(v) => { got = v; }} />);
    await userEvent.click(screen.getByRole('button', { name: 'open' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toBeNull();
    unmount();
    render(<Harness optional onDone={(v) => { got = v; }} />);
    await userEvent.click(screen.getByRole('button', { name: 'open' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Create' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toBe('');
  });
});
