'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { getTenant } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import { openSidePanel } from '@/shell/registry/side-panels';

/** Raised for "split" mode; the object's list page claims it (`detail.handled`) and shows the record beside the list. */
export const SPLIT_OPEN_EVENT = 'kasuwa:split-open';
export type SplitOpenDetail = { object: string; id: string; handled?: boolean };

/** Opens a record the way App preferences > "Records open in" says: side panel, full page, or beside the list. */
export function useOpenRecord() {
  const { openRecordsIn } = usePreferences();
  const router = useRouter();
  return useCallback((object: string, id: string) => {
    const tenant = getTenant();
    if (openRecordsIn === 'page') { router.push(`/${tenant}/objects/${object}/${id}`); return; }
    if (openRecordsIn === 'split') {
      const detail: SplitOpenDetail = { object, id };
      window.dispatchEvent(new CustomEvent<SplitOpenDetail>(SPLIT_OPEN_EVENT, { detail }));
      if (detail.handled) return;
    }
    openSidePanel('record.preview', { object, id, tenant });
  }, [openRecordsIn, router]);
}
