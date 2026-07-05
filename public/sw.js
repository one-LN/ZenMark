const CACHE_VERSION = 'zenmark-shell-v407';
const APP_SHELL = [
  '/',
  '/index.html',
  '/404.html',
  '/dist/tailwind.css',
  '/vendor/fontawesome/zenmark-icons.css',
  '/vendor/fontawesome/webfonts/fa-solid-900.woff2',
  '/utils.js?v=5.0.11',
  '/api.js?v=5.0.26',
  '/drag.js?v=5.0.0',
  '/filter.js?v=5.1.26',
  '/render.js?v=5.3.120',
  '/theme.js?v=5.0.18',
  '/modal.js?v=5.0.12',
  '/shortcuts.js?v=5.0.3',
  '/app.js?v=5.2.75',
  '/favicon.svg',
  '/site.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/covers/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(fetch(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        return response;
      });
    })
  );
});
