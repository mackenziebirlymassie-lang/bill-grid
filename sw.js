/* BILL-GRID v1.1.0 — Offline-First Service Worker */

const CACHE_NAME = 'bill-grid-v1.1.1';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './css/tokens.css',
  './css/layout.css',
  './fonts/jetbrains-mono-400.woff2',
  './fonts/jetbrains-mono-700.woff2',
  './fonts/sans-var.woff2',
  './js/calc.js',
  './js/crypto.js',
  './js/store.js',
  './js/state-machine.js',
  './js/export.js',
  './js/modals.js',
  './js/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
