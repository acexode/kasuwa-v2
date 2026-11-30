'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@kasuwa/ui';

export type { ChartKind } from './charts';

/** recharts is large; load it only when a chart is actually shown. */
export const Chart = dynamic(() => import('./charts').then((m) => m.Chart), { ssr: false, loading: () => <Skeleton className="h-full min-h-32 w-full" /> });
