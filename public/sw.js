// Network-first for navigations (to pick up new deployments), cache-first for hashed assets.
// The current index.html's assets are cached up front, so the game also starts offline right after
// the very first visit (the page loads its JS/CSS before this worker takes control).
const CACHE = 'pocket-factory-v2';
const SHELL = ['./', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

/** Absolute URLs of the hashed JS/CSS referenced by an index.html. */
function assetsOf(html) {
  return [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => new URL(m[1], self.registration.scope).href);
}

/** Store a freshly fetched index.html, make sure its assets are cached, and drop assets of older builds. */
async function cacheBuild(res) {
  const c = await caches.open(CACHE);
  const html = await res.clone().text();
  await c.put('./index.html', res);
  const assets = assetsOf(html);
  await Promise.all(assets.map((u) => c.match(u, { ignoreVary: true }).then((hit) => hit || c.add(u).catch(() => {}))));
  for (const k of await c.keys()) if (k.url.includes('/assets/') && !assets.includes(k.url)) await c.delete(k);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const c = await caches.open(CACHE);
      await c.addAll(SHELL);
      await cacheBuild(await fetch('./index.html', { cache: 'no-cache' }));
    })(),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) event.waitUntil(cacheBuild(res.clone()));
          return res;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }

  event.respondWith(
    // Hashed assets never change, so ignore Vary (module scripts carry an Origin header the precache lacks).
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
