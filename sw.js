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
  './js/long-press.js',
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
  './js/vendor/leaflet/leaflet.js',
  './js/vendor/leaflet/leaflet.css',
  './js/vendor/leaflet/images/layers.png',
  './js/vendor/leaflet/images/layers-2x.png',
  './js/vendor/leaflet/images/marker-icon.png',
  './js/vendor/leaflet/images/marker-icon-2x.png',
  './js/vendor/leaflet/images/marker-shadow.png',
];

self.addEventListener('install', (event) => {
  // EN: `cache: 'reload'` bypasses the HTTP cache, so a new worker never stores
  //     files of the previous deploy under the new cache name.
  // UA: `cache: 'reload'` обходить HTTP-кеш, тож новий воркер не збереже файли
  //     попереднього релізу під новим іменем кешу.
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))
    )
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

/**
 * EN: Cache-first for EVERYTHING of this origin, the page and app.js included.
 *     The app always runs as one whole version: the cached one until the user
 *     applies an update. (Serving index.html / app.js from the network while
 *     the other modules came from the old cache mixed two versions and broke
 *     the first launch after every release.)
 * UA: Cache-first для ВСЬОГО з цього origin, включно зі сторінкою та app.js.
 *     Застосунок завжди працює як одна ціла версія: кешована, поки користувач
 *     не застосує оновлення. (Коли index.html / app.js бралися з мережі, а решта
 *     модулів — зі старого кешу, версії змішувались і перший запуск після
 *     кожного релізу ламався.)
 */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html').then((c) => c || fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((response) => response || fetch(req))
  );
});
