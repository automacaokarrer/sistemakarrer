const CACHE = "karrer-shell-v5";
const SHELL = ["/", "/manifest.webmanifest", "/karrer-icon.png"];
const MAX_ASSETS = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  // Arquivos de /assets/ têm hash no nome (nunca mudam): servem do cache na hora e só vão à rede na primeira vez.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const response = await fetch(event.request);
      // Nunca guarda HTML no lugar de CSS/JS (fallback do app durante um deploy): ficava preso e quebrava a tela inteira.
      const isHtml = /text\/html/i.test(response.headers.get("content-type") ?? "");
      if (response.ok && !isHtml) {
        await cache.put(event.request, response.clone());
        const keys = await cache.keys();
        const assets = keys.filter((request) => new URL(request.url).pathname.startsWith("/assets/"));
        if (assets.length > MAX_ASSETS) await cache.delete(assets[0]);
      }
      return response;
    }));
    return;
  }
  // Páginas e demais arquivos: rede primeiro (sempre a versão nova), cache só se estiver offline.
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request).then((response) => response ?? caches.match("/"))));
});
