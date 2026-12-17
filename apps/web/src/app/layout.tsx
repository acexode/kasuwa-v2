import type { Metadata, Viewport } from 'next';
import { Inter, Noto_Sans_Mono } from 'next/font/google';
import { getLocale, getMessages } from 'next-intl/server';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { dirFor } from '@/i18n/config';
import { MessagesProvider } from '@/i18n/messages-provider';
import { messagesForPath } from '@/i18n/route-messages';
import { earlyRefreshScript } from '@/lib/early-refresh';
import { themeInitScript } from '@/lib/theme';
import { Providers } from './providers';
import './globals.css';

// Inter and Noto Sans Mono cover the Hausa, Yoruba, Igbo and Twi glyphs that Geist lacks. Exposed as --k-font-*-loaded and consumed by the --k-font-sans/mono tokens.
const sans = Inter({ subsets: ['latin', 'latin-ext', 'vietnamese'], weight: ['400', '500', '600'], display: 'swap', variable: '--k-font-sans-loaded' });
const mono = Noto_Sans_Mono({ subsets: ['latin', 'latin-ext', 'vietnamese'], weight: ['400', '500'], display: 'swap', variable: '--k-font-mono-loaded' });

export const metadata: Metadata = { title: { default: 'Kasuwa', template: '%s · Kasuwa' }, description: 'Kasuwa CRM' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  // First page only: later routes are fetched by MessagesProvider on navigation.
  const path = (await headers()).get('x-kasuwa-path');
  const messages = messagesForPath((await getMessages()) as Record<string, unknown>, path);
  return (
    <html lang={locale} dir={dirFor(locale)} className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: earlyRefreshScript }} />
      </head>
      <body>
        <MessagesProvider locale={locale} messages={messages} initialPath={path}>
          <Providers>{children}</Providers>
        </MessagesProvider>
      </body>
    </html>
  );
}
