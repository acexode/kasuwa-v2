'use client';

import { useCallback } from 'react';
import { callHref } from './personal-behaviour';
import { usePreferences } from './preferences';

/** Honours App preferences > "Click to call": the softphone callback, a WhatsApp chat, or the device dialler. */
export function usePlaceCall() {
  const { clickToCall } = usePreferences();
  return useCallback((number: string, viaSoftphone: () => void) => {
    const href = callHref(clickToCall, number);
    if (!href) viaSoftphone();
    else if (href.startsWith('tel:')) window.location.href = href;
    else window.open(href, '_blank', 'noopener');
  }, [clickToCall]);
}
