/* ASU Simulator service worker. Built by the swManifest() plugin in vite.config.ts, which replaces
 * __BUILD__ and __MANIFEST__. Not bundled by Vite and not imported by the app.
 *
 * Why: GitHub Pages sends every file with Cache-Control: max-age=600 and can't be told otherwise, so
 * without this a returning visitor re-validates (and after 10 minutes may re-download) the whole campus.
 *
 * - MANIFEST maps every file in dist/ to a content hash. A file is cached once per hash, in one cache
 *   that survives deploys, so a new deploy only downloads files whose bytes changed.
 * - Cache-first for every manifest file (JS, CSS, fonts, data, textures, models): bytes for a given hash
 *   never change. Files not yet cached are fetched from the network and cached on the way through.
 * - Navigations (index.html) are network-first with a 3 s timeout, falling back to the cached page,
 *   so a deploy shows up on the next visit and the simulator still opens offline.
 * - Install precaches only the critical path (CRITICAL). It is registered after the first playable
 *   frame, so it never competes with the first visit for bandwidth.
 */
const BUILD = '__BUILD__';
const MANIFEST = __MANIFEST__; // { "assets/index-abc.js": "sha1", ... } (paths relative to the sw scope)
const CRITICAL = __CRITICAL__; // paths to precache on install
const CACHE = 'asu-sim-v1';
const SCOPE = new URL(self.registration.scope);

const keyFor = (rel) => new URL(`${rel}${rel.includes('?') ? '&' : '?'}__h=${MANIFEST[rel]}`, SCOPE).href;
function relOf(url) {
  const u = new URL(url);
  if (u.origin !== SCOPE.origin || !u.pathname.startsWith(SCOPE.pathname)) return null;
  const rel = decodeURIComponent(u.pathname.slice(SCOPE.pathname.length)) || 'index.html';
  return rel in MANIFEST ? rel : null;
}

async function cacheFirst(req, rel) {
  const cache = await caches.open(CACHE);
  const key = keyFor(rel);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
  return res;
}

async function networkFirstPage(req) {
  const cache = await caches.open(CACHE);
  const key = keyFor('index.html');
  try {
    const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
    if (res.ok) cache.put(key, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return (await cache.match(key)) ?? (await cache.match(req, { ignoreSearch: true })) ?? Promise.reject(e);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Most of these are still in the HTTP cache from the visit that registered us, so this is cheap.
    await Promise.all(CRITICAL.map(async (rel) => {
      const key = keyFor(rel);
      if (await cache.match(key)) return;
      try { const res = await fetch(new URL(rel, SCOPE)); if (res.ok) await cache.put(key, res); } catch { /* next visit */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // drop entries whose content hash is no longer in this build, and any caches from older schemes
    for (const name of await caches.keys()) if (name !== CACHE && name.startsWith('asu-sim')) await caches.delete(name);
    const cache = await caches.open(CACHE);
    const live = new Set(Object.keys(MANIFEST).map(keyFor));
    for (const req of await cache.keys()) if (!live.has(req.url)) await cache.delete(req);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (req.mode === 'navigate') { event.respondWith(networkFirstPage(req)); return; }
  const rel = relOf(req.url);
  if (rel && rel !== 'sw.js') event.respondWith(cacheFirst(req, rel));
});

self.addEventListener('message', (e) => { if (e.data === 'build') e.source?.postMessage({ build: BUILD }); });
