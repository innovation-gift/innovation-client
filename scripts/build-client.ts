import { $ } from "bun";

// The browser keeps its own tag even when an open tab outlives a deployment.
const tag = (await $`bun run --silent build:tag`.text()).trim();
await $`bun build src/main.tsx "--external=/art/*" --target=browser --outdir=dist --minify --production --define ${`__CLIENT_BUILD__=${JSON.stringify(tag)}`}`;
await $`bun build src/sw.ts --target=browser --outdir=dist --minify --production`;
await Bun.write("dist/build-tag.txt", `${tag}\n`);
