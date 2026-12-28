import { resolve, sep } from "node:path";
const dir = resolve("dist/offline");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 47329),
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = resolve(dir, path === "/" ? "index.html" : `.${path}`);
    if (!file.startsWith(dir + sep)) return new Response(null, { status: 404 });
    const body = Bun.file(file);
    if (!(await body.exists())) return new Response(null, { status: 404 });
    return new Response(body, {
      headers: {
        "Cache-Control": "no-cache",
        "Content-Type": path.endsWith(".webmanifest") ? "application/manifest+json" : body.type,
      },
    });
  },
});
console.log("Innovation Offline", server.url.href);
