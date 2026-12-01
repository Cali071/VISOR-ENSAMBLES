// Service worker: guarda la app completa (página, lector y .wasm ~7 MB) para que ande sin internet.
// Al publicar cambios, subí el número de VERSION: así la tablet baja la versión nueva
// la próxima vez que abra la app con conexión y borra la anterior.
const VERSION = 'visor-v2';
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'lector.js',
  'occt-import-js.js',
  'occt-import-js.wasm',
  'vendor/three.min.js',
  'vendor/OrbitControls.js',
  'vendor/fonts/fonts.css',
  'vendor/fonts/barlow-latin-500-normal.woff2',
  'vendor/fonts/barlow-latin-600-normal.woff2',
  'vendor/fonts/barlow-latin-700-normal.woff2',
  'vendor/fonts/barlow-semi-condensed-latin-500-normal.woff2',
  'vendor/fonts/barlow-semi-condensed-latin-600-normal.woff2',
  'vendor/fonts/jetbrains-mono-latin-400-normal.woff2',
  'vendor/fonts/jetbrains-mono-latin-500-normal.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // cualquier dirección dentro de la app abre la página guardada
    e.respondWith(caches.match('index.html').then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
