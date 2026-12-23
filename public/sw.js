// Keeps the app and set data on the device so everything but identifying and syncing works offline.
const FILES = [/* files */];
const CACHE = 'files';
const url = f => new URL(f, self.registration.scope).href;
// The picture tools and detector are big, so they are kept the first time they are used.
const FIRST = FILES.filter(f => !/\.(wasm|onnx)$|vision\.worker/.test(f));

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FIRST.map(f => new Request(url(f), { cache: 'no-cache' }))))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), keep = new Set(FILES.map(url));
  for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), page = request.mode === 'navigate', key = page ? url('./') : request.url;
    const fresh = () => fetch(request).then(async r => { if (r.ok) await c.put(key, r.clone()); return r; });
    const kept = await c.match(key);
    if (page) return fresh().catch(() => kept ?? Response.error()); // newest page when online
    if (!kept) return fresh();
    if (!request.url.includes('/assets/')) e.waitUntil(fresh().catch(() => {})); // set data and detector: use now, renew for next time
    return kept;
  })());
});
