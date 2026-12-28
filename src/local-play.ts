declare const __OFFLINE__: boolean;
export const offline = typeof __OFFLINE__ !== "undefined" && __OFFLINE__;
let worker: Worker | undefined;
let serial = 0;
const waiting = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (reason: Error) => void }
>();
export function localRequest<T>(route: string, data?: unknown): Promise<T> {
  if (!worker) {
    worker = new Worker("/game.js", { type: "module", name: "Innovation Offline" });
    worker.onmessage = ({ data: { id, value, error } }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      if (error) call?.reject(new Error(error));
      else call?.resolve(value);
    };
    worker.onerror = () => {
      for (const call of waiting.values())
        call.reject(new Error("Local engine failed to start. Reopen Innovation Offline."));
      waiting.clear();
      worker?.terminate();
      worker = undefined;
    };
  }
  const id = ++serial;
  const result = new Promise<unknown>((resolve, reject) => waiting.set(id, { resolve, reject }));
  worker.postMessage({ id, route, data });
  return result as Promise<T>;
}
