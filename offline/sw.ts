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

sw.addEventListener("message", (e) => {
  const client = e.data?.installed;
  if (typeof client !== "string" || sw.location.hostname !== "127.0.0.1") return;
  e.waitUntil(
    (async () => {
      const build = await (await caches.open(CACHE)).match("/build.json");
      if (build && (await build.json()).client === client)
        await fetch(`/__installed/${encodeURIComponent(client)}`, { cache: "no-store" }).catch(() => {});
    })(),
  );
});

async function installerWindows() {
  const clients = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
  return clients.filter((client) => new URL(client.url).searchParams.has("install"));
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
    if (sw.registration.active && (await installerWindows()).length) await sw.skipWaiting();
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
      const older = (await caches.keys()).filter((name) => name.startsWith(prefix) && name !== CACHE);
      for (const name of older) await caches.delete(name);
      const updating = (await installerWindows()).filter((c) => c.frameType === "top-level");
      await sw.clients.claim();
      // The first edition serves its cached menu while Chrome checks for updates.
      // Refresh only installer tabs. Never navigate an open table.
      if (older.length) for (const client of updating) void client.navigate(client.url).catch(() => {});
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

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await sw.clients.matchAll({ type: "window" });
      const table = windows.find((client) => new URL(client.url).hash === "#play");
      if (table) await table.focus();
      else await sw.clients.openWindow("/#play");
    })(),
  );
});
