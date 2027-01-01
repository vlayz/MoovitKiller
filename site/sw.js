// Пази самия сайт и последното разписание, за да се отваря и при слаб интернет.
const C = 'spirka-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(C);
    if (u.search.startsWith('?v=')) { // данни с номер на версия: не се променят
      const hit = await c.match(e.request); if (hit) return hit;
    }
    try {
      const r = await fetch(e.request, { cache: 'no-cache' }); // винаги пита за нова версия
      if (r.status === 200) { // видеото идва на парчета (206), а те не се пазят
        c.put(e.request, r.clone());
        if (u.pathname.endsWith('data/meta.json')) {
          const { v } = await r.clone().json();
          for (const k of await c.keys()) { const q = new URL(k.url).search; if (q.startsWith('?v=') && q !== '?v=' + v) c.delete(k); }
        }
      }
      return r;
    } catch (err) { const hit = await c.match(e.request, { ignoreSearch: false }); if (hit) return hit; throw err; }
  })());
});
