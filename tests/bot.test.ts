import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { app } from "../server/app";
import { type BotChooseContext, loadBotChooser } from "../server/bot";
import { matches, selectedBot } from "../server/matches";
import type { Catalog, Game } from "../src/model";
import { fakeEngine } from "./fakeEngine";

const INNOBOT_DIR = resolve(import.meta.dir, "../../innobot");
const HAS_INNOBOT_MODELS =
  existsSync(resolve(INNOBOT_DIR, "src/adapter.ts")) &&
  (existsSync(resolve(INNOBOT_DIR, "models/v4-base/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v3-base/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v1-base/model.onnx"))) &&
  (existsSync(resolve(INNOBOT_DIR, "models/v4-ultimate/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v3-ultimate/model.onnx")) ||
    existsSync(resolve(INNOBOT_DIR, "models/v2-ultimate/model.onnx")));

describe("Bot loader, generation selector & /healthz mode", () => {
  test("falls back cleanly to heuristic when disabled or missing", async () => {
    const disabled = await loadBotChooser({ innobotDir: INNOBOT_DIR, enabled: false });
    expect(disabled.info.mode).toBe("heuristic");
    expect(disabled.info.reason).toContain("INNOBOT_ENABLED=0");
    await disabled.close();

    const missing = await loadBotChooser({ innobotDir: "/nonexistent/innobot-path" });
    expect(missing.info.mode).toBe("heuristic");
    expect(missing.info.reason).toContain("adapter not found");
    await missing.close();
  });

  test("validates bot generation, stores it on the match, and forwards it to the bot chooser", async () => {
    expect(selectedBot(undefined)).toBe("auto");
    expect(selectedBot("v5")).toBe("v5");
    expect(selectedBot("v4")).toBe("v4");
    expect(selectedBot("heuristic")).toBe("heuristic");
    expect(() => selectedBot("v99")).toThrow();

    const engine = fakeEngine();
    const catalog = { cards: {}, visible: {} } as unknown as Catalog;
    const seen: BotChooseContext[] = [];
    const games = matches(engine.url, ":memory:", catalog, {
      bot: {
        choose: (_snap, _cat, ctx) => {
          if (ctx) seen.push(ctx);
          return { index: 0 };
        },
      },
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", botMode: "neural" }),
    });
    try {
      const post = (path: string, body: unknown, cookie = "") =>
        fetch(`${server.url.origin}${path}`, {
          method: "POST",
          headers: {
            Origin: server.url.origin,
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify(body),
        });

      const bad = await post("/api/new", { extensions: [], bot: "invalid" });
      expect(bad.status).toBe(400);

      const createdRes = await post("/api/new", { extensions: [], autoplay: true, bot: "v4" });
      expect(createdRes.status).toBe(200);
      const cookie = createdRes.headers.get("set-cookie")?.split(";")[0] ?? "";
      const created = (await createdRes.json()) as Game;
      expect(created.bot).toBe("v4");

      const moveRes = await post(
        "/api/move",
        { matchId: created.view.matchId, seq: created.streamSeq, index: -1 },
        cookie,
      );
      expect(moveRes.status).toBe(200);
      expect(seen.at(-1)?.generation).toBe("v4");

      const defaultRes = await post("/api/new", { extensions: [], autoplay: true }, cookie);
      expect(defaultRes.status).toBe(200);
      const defGame = (await defaultRes.json()) as Game;
      expect(defGame.bot).toBeUndefined();
    } finally {
      server.stop(true);
      games.close();
      engine.stop();
    }
  });

  test("reports bot mode on /healthz", async () => {
    const engine = fakeEngine();
    const catalog = { cards: {}, visible: {} } as unknown as Catalog;
    const games = matches(engine.url, ":memory:", catalog);
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: app({ games, catalogJson: "{}", assets: new Map(), cookie: "test", botMode: "neural" }),
    });
    try {
      const res = await fetch(`${server.url.origin}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, bot: "neural" });
    } finally {
      server.stop(true);
      games.close();
      engine.stop();
    }
  });

  test.skipIf(!HAS_INNOBOT_MODELS)(
    "loads neural v4/v5 models with leak-safe noop prober from sibling innobot",
    async () => {
      const bot = await loadBotChooser({
        root: resolve(import.meta.dir, "../../innovation"),
        innobotDir: INNOBOT_DIR,
      });
      try {
        expect(bot.info.mode).toBe("neural");
        expect(bot.info.baseModel).toMatch(/v[134]-base\/model\.onnx$/);
        expect(bot.info.ultimateModel).toMatch(/v[234]-ultimate\/model\.onnx$/);
        if (existsSync(resolve(INNOBOT_DIR, "models/v5-base/model.onnx"))) {
          expect(bot.info.base2pLabel).toBe("v5-base");
        }
        if (existsSync(resolve(INNOBOT_DIR, "models/v5-ultimate/model.onnx"))) {
          expect(bot.info.ultimate2pLabel).toBe("v5-ultimate");
        }
        expect(bot.info.noopProbeActive).toBe(true);
      } finally {
        await bot.close();
      }
    },
  );
});
