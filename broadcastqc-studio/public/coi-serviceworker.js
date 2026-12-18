/*
 * coi-serviceworker.js — BroadcastQC Studio
 * Basado en la técnica de coi-serviceworker (gzuidhof, MIT).
 *
 * Un solo service worker cumple dos funciones (dos SW en el mismo alcance se pisarían):
 *  1. Inyecta Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy en todas las
 *     respuestas para habilitar SharedArrayBuffer en GitHub Pages (que no permite headers).
 *  2. Caché offline de la PWA: red primero para el HTML, caché primero para assets y
 *     núcleos de FFmpeg (≈32 MB, se descargan una sola vez).
 */
/* eslint-disable no-restricted-globals */
const CACHE = 'bqc-cache-v1';

if (typeof window === 'undefined') {
  // ===================== Contexto Service Worker =====================
  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.addAll(['./', './index.html', './manifest.json']).catch(() => undefined))
        .then(() => self.skipWaiting()),
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
        .then(() => self.clients.claim()),
    );
  });

  self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'deregister') {
      self.registration
        .unregister()
        .then(() => self.clients.matchAll())
        .then((clients) => clients.forEach((client) => client.navigate(client.url)));
    }
  });

  const withIsolationHeaders = (response) => {
    if (!response || response.status === 0) return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  const isCacheableAsset = (url) =>
    /\/assets\//.test(url.pathname) ||
    /\/ffmpeg\//.test(url.pathname) ||
    /\/icons\//.test(url.pathname) ||
    /\.(js|css|wasm|png|svg|woff2?)$/.test(url.pathname);

  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
    if (request.method !== 'GET') return;
    if (request.headers.has('range')) return; // medios con rangos: que los maneje el navegador

    const url = new URL(request.url);
    const sameOrigin = url.origin === self.location.origin;

    if (!sameOrigin) {
      event.respondWith(fetch(request).then(withIsolationHeaders).catch(() => Response.error()));
      return;
    }

    if (request.mode === 'navigate') {
      // Red primero: así las actualizaciones publicadas llegan enseguida.
      event.respondWith(
        fetch(request)
          .then((response) => {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
            return withIsolationHeaders(response);
          })
          .catch(() =>
            caches
              .match(request)
              .then((cached) => cached || caches.match('./index.html'))
              .then((cached) => (cached ? withIsolationHeaders(cached) : Response.error())),
          ),
      );
      return;
    }

    if (isCacheableAsset(url)) {
      // Caché primero: assets con hash y núcleos de FFmpeg no cambian.
      event.respondWith(
        caches.match(request).then((cached) => {
          if (cached) return withIsolationHeaders(cached);
          return fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
            }
            return withIsolationHeaders(response);
          });
        }),
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then(withIsolationHeaders)
        .catch(() => caches.match(request).then((cached) => (cached ? withIsolationHeaders(cached) : Response.error()))),
    );
  });
} else {
  // ===================== Contexto ventana (registro) =====================
  (() => {
    const isDevServer = location.port === '5173';
    if (isDevServer) return; // en desarrollo Vite ya envía COOP/COEP y no queremos caché.
    if (!window.isSecureContext || !('serviceWorker' in navigator)) {
      console.warn('[BroadcastQC] Service worker no disponible: sin modo offline ni multihilo.');
      return;
    }

    const reloadedKey = 'bqc-coi-reloaded';
    const script = document.currentScript;
    const swUrl = script ? script.src : './coi-serviceworker.js';

    navigator.serviceWorker.register(swUrl).then(
      (registration) => {
        registration.addEventListener('updatefound', () => {
          console.info('[BroadcastQC] Nueva versión de la app descargada.');
        });
        if (window.crossOriginIsolated) {
          sessionStorage.removeItem(reloadedKey);
          return;
        }
        // Primera visita: recargar una sola vez para que el SW controle la página y aplique los headers.
        const reload = () => {
          if (sessionStorage.getItem(reloadedKey)) {
            console.warn('[BroadcastQC] No se pudo activar el aislamiento: se usará FFmpeg en un solo hilo.');
            return;
          }
          sessionStorage.setItem(reloadedKey, '1');
          window.location.reload();
        };
        if (registration.active && navigator.serviceWorker.controller) {
          reload();
        } else {
          navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
        }
      },
      (err) => console.error('[BroadcastQC] Error registrando el service worker:', err),
    );
  })();
}
