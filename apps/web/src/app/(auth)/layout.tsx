import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Card } from '@kasuwa/ui';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('auth');
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-bg-subtle px-4 py-10">
      <div className="flex flex-col items-center gap-1 text-center">
        <div className="flex size-10 items-center justify-center rounded-lg bg-primary text-lg font-bold text-fg-on-primary" aria-hidden>
          K
        </div>
        <h1 className="text-xl font-semibold">Kasuwa</h1>
        <p className="text-base text-fg-muted">{t('tagline')}</p>
      </div>
      <Card className="w-full max-w-sm p-5">{children}</Card>
    </main>
  );
}
