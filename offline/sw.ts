/// <reference lib="webworker" />
export {};
declare const FILES: [string, string][];
declare const CACHE: string;
const sw = globalThis as unknown as ServiceWorkerGlobalScope;
const prefix = "innovation-offline-";
const urls = new Set(FILES.map(([url]) => url));
async function progress(message: object) {
  for (const client of await sw.clients.matchAll({ includeUncontrolled: true, type: "window" }))
    client.postMessage(message);
}

async function install() {
  const cache = await caches.open(CACHE);
  let done = 0;
  let next = 0;
  async function download() {
    while (next < FILES.length) {
      const [path, expected] = FILES[next++];
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) throw Error(path);
      const bytes = await response.clone().arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      if (btoa(String.fromCharCode(...digest)) !== expected) throw Error(path);
      await cache.put(path, response);
      done++;
      if (done % 12 === 0 || done === FILES.length) await progress({ done, total: FILES.length });
    }
  }
  try {
    await Promise.all(Array.from({ length: 6 }, download));
  } catch (e) {
    next = FILES.length;
    await caches.delete(CACHE);
    await progress({ failed: true });
    throw e;
  }
}
sw.addEventListener("install", (e) => e.waitUntil(install()));
sw.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(prefix) && name !== CACHE) await caches.delete(name);
      await sw.clients.claim();
    })(),
  ),
);
sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  e.respondWith(
    (async () => {
      if (url.origin !== sw.location.origin || !urls.has(path))
        return new Response("Not in offline edition", { status: 404 });
      const response = await (await caches.open(CACHE)).match(path);
      return response ?? new Response("Offline file missing", { status: 503 });
    })(),
  );
});
