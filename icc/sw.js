// Keeps the guide working where the network does not: everything it needs is kept on the phone after the first visit.
//   One publication is one set of files that belong together: the plan, the scan fitted to it, the code that reads
//   them. BUILD names it (publish.py writes it). A phone that kept an earlier publication goes on using that one, whole,
//   until this file arrives changed; then the new one is fetched, replaces the old one, and the page reloads once.
//   Pieces of the scan carry the scan's own build in the address (?v=…) and never change: they are kept apart and
//   outlive a publication that left the scan alone.
//   (on a development machine: the network first, so an edit shows on reload)
const BUILD = '7036335933';
const CACHE = 'icc-' + BUILD, PIECES = 'icc-scan';
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);
const SHELL = ['./', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'js/main.js', 'js/world.js', 'js/details.js', 'js/textures.js', 'js/batch.js', 'js/nav.js', 'js/scan.js', 'js/search.js', 'js/qr.js',
  'lib/three/build/three.module.js', 'lib/three/build/three.core.js', 'lib/three/addons/utils/BufferGeometryUtils.js',
  'data/venue.json', 'data/nav.json', 'data/details.json', 'data/tracks.json', 'data/fit.json', 'data/events.json', 'data/posters.json', 'data/scan/manifest.json'];

self.addEventListener('install', (e) => {
  // asked of the host itself, not of the browser's own store, so the set is the one this file came with;
  // one file that fails must not stop the rest from being kept: it is fetched when first asked for
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'no-cache' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k !== PIECES) await caches.delete(k);
    try {                                                     // pieces of a scan that is no longer the published one
      const m = await (await caches.open(CACHE)).match('data/scan/manifest.json'), build = m && (await m.json()).build;
      const pieces = await caches.open(PIECES);
      if (build) for (const r of await pieces.keys()) if (!r.url.endsWith('?v=' + build)) await pieces.delete(r);
    } catch (err) { /* they stay until the next publication */ }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope) || url.pathname.includes('/capture/')) return;
  const page = req.mode === 'navigate', piece = url.search.startsWith('?v=');
  e.respondWith((async () => {
    const cache = await caches.open(piece ? PIECES : CACHE);
    const key = page ? new Request(new URL('./', self.registration.scope).href) : req;       // the page is one page, whatever its ?e=…
    const kept = await cache.match(key);
    const fresh = () => fetch(req).then((res) => { if (res.ok) cache.put(key, res.clone()).catch(() => {}); return res; });
    if (DEV && !piece) { try { return await fresh(); } catch (err) { if (kept) return kept; throw err; } }
    return kept || fresh();
  })());
});
