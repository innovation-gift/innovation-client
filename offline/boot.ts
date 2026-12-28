export {};
async function start() {
  const label = document.getElementById("status");
  const progress = document.querySelector("progress");
  if (!("serviceWorker" in navigator)) throw Error("Open this page in Chrome using HTTPS or localhost.");
  const sw = navigator.serviceWorker;
  const installer = new URL(location.href).searchParams.get("install");
  if (installer && sw.controller) {
    const { client } = await fetch("/build.json").then((r) => r.json());
    if (client !== installer) {
      if (label) label.textContent = "Updating game files…";
      await (await sw.ready).update();
      return;
    }
  }
  if (!sw.controller) {
    await new Promise<void>((resolve, reject) => {
      const fail = () =>
        reject(Error("Download interrupted. Check your connection and free storage, then retry."));
      sw.addEventListener("message", ({ data }) => {
        if (data.failed) fail();
        if (data.total && label && progress) {
          const value = Math.floor((data.done * 100) / data.total);
          progress.value = value;
          label.textContent = `Saving game files · ${value}%`;
        }
      });
      sw.addEventListener("controllerchange", () => resolve(), { once: true });
      sw.register("/sw.js", { scope: "/" })
        .then((reg) => {
          const worker = reg.installing;
          if (worker)
            worker.addEventListener("statechange", () => {
              if (worker.state === "redundant") fail();
            });
          else if (!reg.waiting && !reg.active) fail();
          if (sw.controller) resolve();
          else if (reg.active && !worker) location.reload();
        })
        .catch(fail);
    });
  }
  if (label) label.textContent = "Opening your table…";
  const main = "/main.js";
  await import(main);
  if (installer) {
    history.replaceState(null, "", "/");
    sw.controller?.postMessage({ installed: installer });
  }
}
start().catch((e) => {
  const label = document.getElementById("status");
  if (label) label.textContent = e.message;
  const retry = document.querySelector("button");
  if (retry) {
    retry.hidden = false;
    retry.onclick = () => location.reload();
  }
});
