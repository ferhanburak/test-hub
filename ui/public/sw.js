// Keeps the app shell so the installed panel opens offline. Requests to GitHub
// are never touched: they carry the token and must be fresh.
const CACHE = 'test-hub-shell-v2';
const EXTRAS = ['./manifest.webmanifest', './icon.svg', './icon-192.png'];

// Built files have a hash in their name; the page says which ones it needs.
const assetsOf = (html) => [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((match) => match[1]);

async function keepShell(response) {
  const cache = await caches.open(CACHE);
  const assets = assetsOf(await response.clone().text());
  const wanted = [...EXTRAS, ...assets].map((path) => new URL(path, self.registration.scope).href);
  const kept = (await cache.keys()).map((request) => request.url);
  await cache.addAll(wanted.filter((url) => !kept.includes(url)));
  // Last, so a kept page always has its files.
  await cache.put('./', response);
  await Promise.all(kept.filter((url) => url.includes('/assets/') && !wanted.includes(url)).map((url) => cache.delete(url)));
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    fetch('./', { cache: 'reload' }).then((response) => {
      if (!response.ok) throw new Error(`Shell: ${response.status}`);
      return keepShell(response);
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) event.waitUntil(keepShell(response.clone()).catch(() => {}));
          return response;
        })
        .catch(async () => (await caches.match('./', { ignoreVary: true })) ?? Response.error()),
    );
    return;
  }
  const keptCopy = () => caches.match(request, { ignoreVary: true });
  // A hashed file never changes; anything else, such as an icon, may.
  event.respondWith(
    request.url.includes('/assets/')
      ? keptCopy().then((kept) => kept ?? fetch(request))
      : fetch(request).catch(async () => (await keptCopy()) ?? Response.error()),
  );
});
