// Service worker minimal : réseau d'abord, cache en secours (hors-ligne).
// Les prix et itinéraires ne sont jamais servis depuis un vieux cache s'il y a du réseau.
const CACHE = "gps-essence-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // On ne met en cache que les fichiers du site (pas les tuiles ni les API IGN).
  if (url.origin !== location.origin && url.hostname !== "unpkg.com") return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
