'use client';

import dynamic from 'next/dynamic';

// Lazy and client-only: the SSE connection and the script runner stay out of the shell bundle.
const Host = dynamic(() => import('./screen-pop').then((m) => m.ScreenPopHost), { ssr: false });

export function ScreenPopMount() {
  return <Host />;
}
