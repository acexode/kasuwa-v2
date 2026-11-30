'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@kasuwa/ui';

/** tiptap + ProseMirror are heavy; pages that only sometimes show an editor load it on demand. */
export const RichEditor = dynamic(() => import('./rich-editor').then((m) => m.RichEditor), { ssr: false, loading: () => <Skeleton className="h-16 w-full" /> });
