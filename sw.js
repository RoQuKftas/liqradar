/* LiqRadar service worker.
   HTML, JS and CSS are fetched network-first so a deploy reaches visitors immediately, with the
   cached copy as the offline fallback. The bundled data files are stale-while-revalidate: instant,
   then refreshed for the next visit. API calls are never cached. */
const CACHE = "liqradar-v5";
const SHELL = [
  "./",
  "index.html",
  "css/style.css",
  "js/app.js",
  "js/math.js",
  "js/data.js",
  "js/chart.js",
  "js/data/venues.json",
  "js/data/candles.json",
  "js/data/coingecko.json",
  "manifest.webmanifest",
  "assets/icon.svg",
  "tests/index.html",
  "tests/cases.json",
];
const DATA = /\/js\/data\/(candles|venues|coingecko)\.json$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone()).catch(() => null);
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone()).catch(() => null);
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // venue APIs and prices stay live
  event.respondWith(DATA.test(url.pathname) ? staleWhileRevalidate(request) : networkFirst(request));
});
