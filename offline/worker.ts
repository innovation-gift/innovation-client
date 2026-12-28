import { sha256 } from "@noble/hashes/sha2.js";
import type { Catalog, Play } from "../src/model";
import { current, deal, move, replay, type Save } from "./game";
import { modelName, releaseModel } from "./neural";

// The browser bundle aliases the two synchronous Bun.CryptoHasher calls to this implementation.
class BrowserHasher {
  private hash = sha256.create();
  constructor(algorithm: string) {
    if (algorithm !== "sha256") throw Error("Unsupported digest");
  }
  update(value: string) {
    this.hash.update(new TextEncoder().encode(value));
  }
  digest() {
    return this.hash.digest();
  }
}
Object.assign(globalThis, { BrowserHasher });

const db = new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open("innovation-offline", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("games");
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function read() {
  const connection = await db;
  return new Promise<Save | undefined>((resolve, reject) => {
    const req = connection.transaction("games").objectStore("games").get("current");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function stamp(s?: Save) {
  return s ? `${s.matchId}/${s.turns.length}` : "";
}
async function write(before: Save | undefined, after: Save) {
  const connection = await db;
  return new Promise<void>((resolve, reject) => {
    const tx = connection.transaction("games", "readwrite", { durability: "strict" });
    const store = tx.objectStore("games");
    const previous = store.get("current");
    previous.onsuccess = () => {
      if (stamp(previous.result) !== stamp(before)) {
        tx.abort();
        return;
      }
      store.put(after, "current");
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("Match changed in another window. Refresh the table."));
  });
}
let catalog: Catalog;
let loaded: Save | undefined;
async function handle(route: string, data: Record<string, unknown>) {
  if (!catalog) catalog = await (await fetch("/catalog.json")).json();
  if (route === "catalog") return catalog;
  if (route === "game") {
    loaded = await read();
    return loaded ? current(loaded, catalog) : null;
  }
  if (route === "replay" && loaded) return replay(loaded);
  if (route === "stats" && loaded)
    return {
      model: modelName(loaded.bot, loaded.seats.length, !!loaded.extensions.length),
      runs: loaded.runs,
    };
  let next: Save;
  if (route === "new") next = deal(data);
  else if (route === "move" && loaded) next = await move(loaded, data as Play, catalog);
  else throw Error("No local game is available.");
  const game = current(next, catalog);
  await write(loaded, next);
  loaded = next;
  if (next.finishedAt || route === "new") await releaseModel().catch(() => {});
  return game;
}
let pending = Promise.resolve();
self.onmessage = ({ data: { id, route, data } }: MessageEvent) => {
  pending = pending.then(async () => {
    try {
      self.postMessage({ id, value: await handle(route, data) });
    } catch (e) {
      self.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
    }
  });
};
