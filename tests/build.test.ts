import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app } from "../server/app";
import { readBuild } from "../server/build";
import { matches } from "../server/matches";
import type { Catalog } from "../src/model";
import { fakeEngine } from "./fakeEngine";

test("staged tags survive packaging without Git, reject malformed files and respect external engines", () => {
  const root = mkdtempSync(join(tmpdir(), "build-"));
  const plugins = join(root, "plugins");
  const bot = join(root, "innobot");
  const dist = join(root, "dist");
  function stamp(file: string, value: string) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${value}\n`);
  }
  try {
    expect(readBuild(root, plugins, bot, false, dist).engine).toBe("unknown");
    stamp(join(dist, "build-tag.txt"), "0.12.1+0123456789");
    stamp(join(dist, "online-tag.txt"), "0.1.1+0000000000");
    stamp(join(root, "packages/engine/dist/build-tag.txt"), "0.2.1+aaaaaaaaaa");
    stamp(join(plugins, "dist/build-tag.txt"), "0.2.3+bbbbbbbbbb-dirty");
    stamp(join(bot, "build-tag.txt"), "0.2.1+unknown");
    expect(readBuild(root, plugins, bot, false, dist)).toEqual({
      client: "0.12.1+0123456789",
      online: "0.1.1+0000000000",
      engine: "0.2.1+aaaaaaaaaa",
      plugins: "0.2.3+bbbbbbbbbb-dirty",
      innobot: "0.2.1+unknown",
    });
    expect(readBuild(root, plugins, bot, true, dist)).toMatchObject({
      engine: "external",
      plugins: "external",
    });
    stamp(join(dist, "build-tag.txt"), "invalid input");
    expect(() => readBuild(root, plugins, bot, false, dist)).toThrow("Invalid build tag");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("GET and HEAD /api/build bypass game sessions and disable caching", async () => {
  const engine = fakeEngine();
  const games = matches(engine.url, ":memory:", { cards: {}, visible: {} } as unknown as Catalog);
  const build = { client: "0.12.1+0123456789", engine: "external", plugins: "external" };
  const handler = app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", build });
  try {
    for (const method of ["GET", "HEAD"]) {
      const response = await handler(new Request("http://localhost/api/build", { method }), {
        timeout() {},
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("set-cookie")).toBe(false);
      expect(await response.text()).toBe(method === "GET" ? JSON.stringify(build) : "");
    }
  } finally {
    games.close();
    engine.stop();
  }
});
