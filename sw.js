/* Rei dos Canais — service worker do PWA.
   Guarda SOMENTE os arquivos da própria página (HTML/CSS/JS/ícones).
   Nunca guarda streams, embeds nem respostas da API de canais. */
var CACHE = 'rei-dos-canais-v1';
var ARQUIVOS = [
  './',
  './index.html',
  './comum.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './pc/',
  './pc/index.html',
  './tv/',
  './tv/index.html',
  './mobile/',
  './mobile/manifest.webmanifest',
  './tv/manifest.webmanifest',
  './mobile/index.html'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(ARQUIVOS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  // Só arquivos do próprio site: API, embeds e streams passam direto, sem cache.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Rede primeiro (página sempre atualizada), cache como reserva offline.
  event.respondWith(
    fetch(event.request).then(function (res) {
      var copia = res.clone();
      caches.open(CACHE).then(function (cache) { cache.put(event.request, copia); });
      return res;
    }).catch(function () {
      return caches.match(event.request, { ignoreSearch: true });
    })
  );
});
