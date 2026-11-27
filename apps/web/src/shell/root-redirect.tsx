'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { homeFor, useAuth } from '@/lib/auth';

export function RootRedirect() {
  const { state } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/sign-in');
    if (state.status === 'authenticated') router.replace(homeFor(state.me));
  }, [state, router]);
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Skeleton className="h-6 w-40" />
    </div>
  );
}
