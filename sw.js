const CACHE_NAME = "delphie-v4";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css",
  "./storage.js",
  "./app.js",
  "./icon.svg",
  "./manifest.webmanifest",
  "./data/program-30d.json",
  "./data/toolbox-b2.json",
  "./data/test-01.json",
  "./data/test-02.json",
  "./data/test-03.json",
  "./data/drills/drill-j2.json",
  "./data/drills/drill-j3.json",
  "./data/drills/drill-j4.json",
  "./data/drills/drill-j5.json",
  "./data/drills/drill-j8.json",
  "./data/drills/drill-j9.json",
  "./data/drills/drill-j10.json",
  "./data/drills/drill-j11.json",
  "./data/drills/drill-j12.json",
  "./data/drills/drill-j17.json",
  "./data/drills/drill-j18.json",
  "./data/drills/drill-j19.json",
  "./data/drills/drill-j20.json",
  "./data/drills/drill-j22.json",
  "./data/drills/drill-j23.json",
  "./data/drills/drill-j24.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((networkResp) => {
        if (networkResp && networkResp.status === 200) {
          const copy = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkResp;
      })
      .catch(() => caches.match(event.request))
  );
});
