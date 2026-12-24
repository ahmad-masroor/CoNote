const CACHE_NAME = 'conote-shell-v1';
const SHELL_URL = '/';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.add(SHELL_URL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('conote-shell-') && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // A separate page: caching it as the shell would replace the app when offline.
  if (url.pathname === '/privacy.html') return;
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/yjs/')) return;

  const isShellAsset = ['script', 'style', 'font', 'image'].includes(request.destination);
  if (request.mode !== 'navigate' && !isShellAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && (isShellAsset || request.mode === 'navigate')) {
        await cache.put(request.mode === 'navigate' ? SHELL_URL : request, response.clone());
        const entries = await cache.keys();
        await Promise.all(entries.slice(100).map(entry => cache.delete(entry)));
      }
      return response;
    } catch {
      const cached = await cache.match(request.mode === 'navigate' ? SHELL_URL : request);
      return cached || Response.error();
    }
  })());
});
