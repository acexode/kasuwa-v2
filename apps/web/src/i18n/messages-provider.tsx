'use client';

import { NextIntlClientProvider } from 'next-intl';
import { usePathname } from 'next/navigation';
import { use, useRef, useState, type ReactNode } from 'react';
import { mergeMessages } from './merge-messages';

type Tree = Record<string, unknown>;

/**
 * The root layout only renders for the first page, so the messages it sends cover that route alone.
 * On client-side navigation this fetches the next route's messages and suspends (keeping the old page on screen)
 * until they are merged in. Nothing is ever dropped, so going back is instant.
 */
export function MessagesProvider({ locale, messages: initial, initialPath, children }: { locale: string; messages: Tree; initialPath: string | null; children: ReactNode }) {
  const pathname = usePathname();
  const [messages, setMessages] = useState<Tree>(initial);
  const state = useRef<{ loaded: Set<string>; pending: Map<string, Promise<void>> }>({ loaded: new Set(initialPath ? [initialPath] : []), pending: new Map() });
  const { loaded, pending } = state.current;

  // No initial path means the layout sent the whole catalog (dev, or no middleware header): nothing to fetch.
  if (initialPath && pathname && !loaded.has(pathname)) {
    let p = pending.get(pathname);
    if (!p) {
      p = fetch(`/i18n-messages?path=${encodeURIComponent(pathname)}`)
        .then((r) => (r.ok ? (r.json() as Promise<Tree>) : Promise.reject(new Error(String(r.status)))))
        .then((add) => setMessages((m) => mergeMessages(m, add)))
        // A failed fetch must not wedge navigation: render with what we have (missing keys fall back to the key text).
        .catch(() => undefined)
        .then(() => {
          loaded.add(pathname);
          pending.delete(pathname);
        });
      pending.set(pathname, p);
    }
    use(p);
  }

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}
