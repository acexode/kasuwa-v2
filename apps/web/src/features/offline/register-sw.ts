/** Registers the service worker once, in production builds only (dev servers change bundles constantly). */
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (process.env.NODE_ENV !== 'production') return;
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
