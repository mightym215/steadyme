// Keeps SteadyMe working with no signal. The newest version wins whenever there is
// one to get; the saved copy is only for when the network can't be reached.

const CACHE = 'steadyme';
const FILES = [
  './', 'style.css', 'logo.svg', 'fonts/albert.woff2', 'manifest.webmanifest', 'images/icon-192.png',
  ...['app', 'backup', 'explain', 'ics', 'language', 'model', 'planner', 'sample', 'time'].map((f) => `src/${f}.js`),
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Only this app's own files. Nothing else is ever fetched, saved or answered.
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch (err) {
      const saved = await cache.match(e.request, { ignoreSearch: true });
      if (saved) return saved;
      throw err;
    }
  })());
});
