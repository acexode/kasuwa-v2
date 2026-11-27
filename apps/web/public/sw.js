/* Kasuwa service worker: web push, plus an app-shell cache so repeat visits and offline loads do not re-download the app. */
const STATIC = 'kasuwa-static-v1';
const PAGES = 'kasuwa-pages-v1';
const KEEP = [STATIC, PAGES];
const MAX_PAGES = 30;
// Never cached: API traffic (record data is kept per user in IndexedDB by the app, and cleared on sign-out) and public
// token pages, whose URL is itself a credential.
const NEVER = /^\/(api|sign|unsubscribe|book|mcp)(\/|$)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(PAGES).then((c) => c.add('/offline.html')).catch(() => undefined).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('kasuwa-') && !KEEP.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  ),
);

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PAGES))) if (!k.url.endsWith('/offline.html')) await cache.delete(k);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;

  // Hashed build assets never change: cache first.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(STATIC).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Pages: network first so a signed-in user always gets fresh HTML; the cached copy only serves when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(PAGES).then((c) => c.put(req, copy).then(() => trim(c)));
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match('/offline.html')) || Response.error()),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = { title: 'Kasuwa', body: '', link: null, tag: undefined };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    /* plain text payload */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, { body: data.body, tag: data.tag, data: { link: data.link }, icon: '/favicon.ico' }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data && event.notification.data.link;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const url = link || '/';
      for (const c of clients) {
        if ('focus' in c) {
          c.navigate(url).catch(() => undefined);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
