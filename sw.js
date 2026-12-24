/**
 * Service Worker — offline asset cache for Report UAV PWA.
 *
 * EN: `ASSETS` must include every first-party `.js` URL loaded by the app (static
 *     graph). If a module is missing, offline navigation can fail after install.
 *     Bump `CACHE_NAME` whenever this list changes.
 * UA: У `ASSETS` мають бути всі власні `.js`, які імпортує застосунок. Якщо
 *     модуль відсутній — офлайн може зламатися. Підвищуйте `CACHE_NAME` при змінах.
 */
const CACHE_NAME = 'uav-report-v40';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './config.json',
  './app-icon-192.png',
  './app-icon-512.png',
  './app-icon-maskable-192.png',
  './app-icon-maskable-512.png',
  './app-icon-apple-180.png',
  './js/app.js',
  './js/db.js',
  './js/constants.js',
  './js/utils.js',
  './js/counter.js',
  './js/coords.js',
  './js/clipboard.js',
  './js/config.js',
  './js/report-format.js',
  './js/report-model.js',
  './js/reports-store.js',
  './js/settings-store.js',
  './js/sync-settings.js',
  './js/sync-queue-store.js',
  './js/google-sheets-api.js',
  './js/sync-service.js',
  './js/report-actions.js',
  './js/longPressEdit.js',
  './js/generate.js',
  './js/form-draft.js',
  './js/confirm-dialog.js',
  './js/input-dialog.js',
  './js/archive-limit.js',
  './js/toast.js',
  './js/filters.js',
  './js/date-utils.js',
  './js/ui-native-datetime.js',
  './js/idb-helpers.js',
  './js/logger.js',
  './js/stock-model.js',
  './js/stock-store.js',
  './js/stock-actions.js',
  './js/sync-queue-processor.js',
  './js/navigation.js',
  './js/pwa-install.js',
  './js/pwa-update.js',
  './js/journal-stats.js',
  './js/streams.js',
  './js/events.js',
  './js/crypto/crypto.js',
  './js/crypto/importExport.js',
  './js/screens/mainForm.js',
  './js/screens/journal.js',
  './js/screens/data.js',
  './js/screens/settings.js',
  './js/screens/map.js',
  './js/screens/help.js',
  './js/screens/stock.js',
  './js/crypto/legacy-import.js',
  './js/vendor/mgrs.esm.js',
  './js/vendor/Sortable.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') {
    event.respondWith(fetch(req));
    return;
  }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    event.respondWith(fetch(req));
    return;
  }
  const path = url.pathname;
  const isShell =
    req.mode === 'navigate' ||
    path.endsWith('/index.html') ||
    path.endsWith('/js/app.js');

  if (isShell) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((c) => c || caches.match('./index.html'))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((response) => response || fetch(req))
  );
});
