/* Conductor PWA service worker.
   Intentionally does not cache sales, database or API responses:
   ticket operations must always use the live application and Supabase. */
const SW_VERSION = 'conductor-pwa-shell-v1';

self.addEventListener('install', event => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('conductor-pwa-') && key !== SW_VERSION).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
