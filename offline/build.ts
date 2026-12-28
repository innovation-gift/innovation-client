import { $ } from "bun";
import { resolve } from "node:path";
import sharp from "sharp";
import { readCatalog } from "../server/catalog";
import { loadRules } from "../server/rules";

const root = resolve("../innovation");
const dir = "dist/offline";
const rules = await loadRules(root);
const catalog = await readCatalog(root, rules.plugins);
if (Object.keys(catalog.cards).length !== 705) throw Error("Expected the complete six-set catalog.");
const client = (await $`bun run --silent build:tag`.text()).trim();
const engine = (await Bun.file("../innovation/packages/engine/dist/build-tag.txt").text()).trim();
const plugins = (await Bun.file("../innovation-plugins/dist/build-tag.txt").text()).trim();
const botVersion = (await Bun.file("../innobot/package.json").json()).version;
const revision = (
  await $`git -C ../innobot describe --always --abbrev=10 --dirty --match ""`.text()
).trim();
const innobot = `${botVersion}+${revision}`;
await $`bun build src/main.tsx "--external=/art/*" --target=browser --outdir=${dir} --minify --production --define ${`__CLIENT_BUILD__=${JSON.stringify(client)}`} --define __OFFLINE__=true`;
const worker = await Bun.build({
  entrypoints: ["offline/worker.ts"],
  target: "browser",
  format: "esm",
  minify: true,
  define: { "Bun.CryptoHasher": "globalThis.BrowserHasher" },
  plugins: [
    {
      name: "offline-rules",
      setup(build) {
        build.onResolve({ filter: /^@innovation\/(engine|card-sdk|plugins)$/ }, ({ path }) => ({
          path: resolve(
            path === "@innovation/plugins"
              ? "../innovation-plugins/dist/index.js"
              : `../innovation/packages/${path.split("/")[1]}/dist/index.js`,
          ),
        }));
        // Innobot keeps the Node file loader and checksum utility after its pure CardTable class.
        // Include only the portable definitions, failing the build if that boundary changes.
        build.onLoad({ filter: /innobot\/src\/cards\.ts$/ }, async ({ path }) => {
          const source = await Bun.file(path).text();
          const start = source.indexOf("export const CARD_SCHEMA_VERSION");
          const end = source.indexOf("export function computeCardsSha256");
          if (start < 0 || end <= start || !source.slice(start, end).includes("export class CardTable"))
            throw Error("Review Innobot's card table exports.");
          return { contents: source.slice(start, end), loader: "ts" };
        });
      },
    },
  ],
});
if (!worker.success) throw new AggregateError(worker.logs);
await Bun.write(`${dir}/game.js`, worker.outputs[0]);
const transpiler = new Bun.Transpiler({ loader: "ts", target: "browser" });
await Bun.write(`${dir}/boot.js`, transpiler.transformSync(await Bun.file("offline/boot.ts").text()));
async function copy(src: string, to: string) {
  const f = Bun.file(src);
  if (!f.size) throw Error(`Missing file ${src}`);
  await Bun.write(`${dir}/${to}`, f);
}
await copy("offline/index.html", "index.html");
await Bun.write(`${dir}/catalog.json`, JSON.stringify(catalog));
await Bun.write(`${dir}/build.json`, JSON.stringify({ client, engine, plugins, innobot }));
for (const id of [...Object.keys(catalog.cards), ...Object.keys(catalog.special)]) {
  await copy(
    `${root}/objects/art/${catalog.cards[id] ? "cards/" : "special/"}${id}.webp`,
    `art/${id}.webp`,
  );
}
for (const scene of ["christmas", "wonder"]) {
  const layers =
    scene === "christmas"
      ? ["mountains", "village", "tree", "pines", "moon", "characters"]
      : ["mountains", "pagoda", "blossom", "characters"];
  for (const layer of layers)
    await copy(`src/${scene}-${layer}.webp`, `art/${scene}-layer-${layer}.webp`);
}
await copy("src/christmas.webp", "art/christmas-village.webp");
for (const asset of ["card-back", "astrolabe-halo", "celestial-rays"])
  await copy(`src/${asset}.webp`, `art/${asset}.webp`);
const icons = [];
for (const size of [192, 512]) {
  const name = `icon-${size}.png`;
  await sharp(`${dir}/art/wonder.webp`).resize(size, size).png().toFile(`${dir}/${name}`);
  const properties = { sizes: `${size}x${size}`, type: "image/png" };
  icons.push({ ...properties, src: `/${name}`, purpose: "any" });
  // This artwork is opaque and the pagoda sits inside the central safe zone.
  const maskable = `icon-maskable-${size}.png`;
  await copy(`${dir}/${name}`, maskable);
  icons.push({ ...properties, src: `/${maskable}`, purpose: "maskable" });
}
await Bun.write(
  `${dir}/manifest.webmanifest`,
  JSON.stringify({
    id: "/",
    name: "Innovation Offline",
    short_name: "Innovation Offline",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#111623",
    background_color: "#111623",
    icons,
  }),
);
for (const file of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
  await copy(`node_modules/onnxruntime-web/dist/${file}`, file);
const features = await Bun.file("../innobot/models/v5-base/cards_features.json").text();
await Bun.write(`${dir}/features.json`, features);
for (const name of ["v5-base", "v5-ultimate", "v4-base", "v4-ultimate"]) {
  const folder = `../innobot/models/${name}/`;
  if ((await Bun.file(`${folder}cards_features.json`).text()) !== features)
    throw Error(`Card features differ for ${name}`);
  await copy(`${folder}model.onnx`, `${name}.onnx`);
}
const files = [];
let bytes = 0;
for (const name of Array.from(new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true })).sort()) {
  if (name === "sw.js" || name.startsWith(".")) continue;
  const data = await Bun.file(`${dir}/${name}`).arrayBuffer();
  bytes += data.byteLength;
  files.push([`/${name}`, new Bun.CryptoHasher("sha256").update(data).digest("base64")]);
}
const js = transpiler
  .transformSync(await Bun.file("offline/sw.ts").text())
  .replace(/export\s*\{\s*\};?/g, "");
const manifest = JSON.stringify(files);
const tag = new Bun.CryptoHasher("sha256")
  .update(manifest + js)
  .digest("hex")
  .slice(0, 20);
await Bun.write(
  `${dir}/sw.js`,
  `const CACHE="innovation-offline-${tag}";const FILES=${manifest};\n${js}`,
);
console.log(`${files.length} verified files · ${(bytes / 1048576).toFixed(1)} MiB · ${tag}`);
