const CACHE="coup-pwa-v30";
const ASSETS=[
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./game-core.mjs",
  "./online-engine.mjs",
  "./online.js",
  "./manifest.json",
  "./assets/coup-seal.svg",
  "./assets/card-back.svg",
  "./assets/roles/duke.svg",
  "./assets/roles/assassin.svg",
  "./assets/roles/captain.svg",
  "./assets/roles/ambassador.svg",
  "./assets/roles/contessa.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;

    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      if (request.mode === "navigate") {
        return (await caches.match("./index.html")) || Response.error();
      }
      return Response.error();
    }
  })());
});
