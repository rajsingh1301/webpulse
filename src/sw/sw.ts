/// <reference lib="webworker" />
/**
 * App-shell service worker: the rider app opens even with no network.
 * API traffic is not touched here; WebPulse handles it in the page.
 */
declare const self: ServiceWorkerGlobalScope;

const SHELL = 'webpulse-shell-v1';
const ASSETS = ['/app', '/dist/app.js', '/dist/app.css', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('webpulse-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isShell = url.pathname.startsWith('/dist/') || ASSETS.includes(url.pathname);
  if (!isShell || url.pathname.startsWith('/api/') || url.pathname.startsWith('/pulse/') || url.pathname.startsWith('/lab/')) return;
  // Network first (fresh code when online), cache when the network fails.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          void caches.open(SHELL).then((c) => c.put(url.pathname === '/app' ? '/app' : event.request, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(event.request, { ignoreSearch: true })) ?? (await caches.match('/app')) ?? Response.error()),
  );
});

export {};
