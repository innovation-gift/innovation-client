import { test, expect } from "@playwright/test";
import { extensions, type Game, type Replay } from "../src/model";

test("install once, relaunch offline, resume, play every bot and replay", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (["error", "warning"].includes(msg.type())) errors.push(msg.text());
  });
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) errors.push(r.url());
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await expect(page.locator("#install button")).toBeHidden();
  await expect(page).toHaveTitle("Innovation Offline");
  await expect(button("New Game")).toBeVisible({ timeout: 60000 });
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await button("New Game").click();
  await expect(page.getByRole("group", { name: "Human players" })).toHaveCount(0);
  await button("4 players").click();
  for (const name of ["Unseen", "Echoes", "Cities", "Artifacts", "Figures"]) await button(name).click();
  await expect(page.getByText("705 cards", { exact: true })).toBeVisible();
  await button("Start game").click();
  const openers = page.locator(".opener");
  await expect(openers).toHaveCount(2);
  const bell = page.locator(".turn-alert-toggle");
  await expect(bell).toBeVisible();
  await expect(bell).toHaveAttribute("aria-label", "Enable background turn alerts");
  const manifest = await page.evaluate(() => fetch("/manifest.webmanifest").then((r) => r.json()));
  for (const size of ["192x192", "512x512"])
    expect(manifest.icons).toContainEqual(expect.objectContaining({ sizes: size, purpose: "maskable" }));
  await context.grantPermissions(["notifications"]);
  await page.reload();
  await expect(bell).toHaveAttribute("data-alerts", "desktop");
  await bell.click();
  await expect(bell).toHaveAttribute("data-alerts", "off");
  await bell.click();
  await expect(bell).toHaveAttribute("data-alerts", "desktop");
  const cards = await openers.allInnerTexts();
  await page.reload();
  await expect(openers).toHaveCount(2);
  expect(await openers.allInnerTexts()).toEqual(cards);
  await openers.first().click();
  await expect(page.locator(".mine .stack").first()).toBeVisible({ timeout: 30000 });
  await page.goto("/#menu");
  await expect(page.getByRole("button", { name: /^Continue/ })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const results = await page.evaluate(
    async (sets) => {
      const worker = new Worker("/game.js", { type: "module" });
      let serial = 0;
      function rpc<T>(route: string, data?: unknown, channel = worker) {
        return new Promise<T>((resolve, reject) => {
          channel.onmessage = ({ data }) =>
            data.error ? reject(Error(data.error)) : resolve(data.value);
          channel.onerror = (e) => reject(Error(e.message));
          channel.postMessage({ id: ++serial, route, data });
        });
      }
      await rpc("game");
      for (let i = 0; i < 32; i++) {
        const enabled = sets.filter((_, bit) => i & (1 << bit));
        const g = await rpc<Game>("new", { extensions: enabled });
        if (g.extensions?.join() !== enabled.join() || g.view.store.target !== 6 + enabled.length)
          throw Error(`Wrong expansion set ${i}`);
      }
      const stale = new Worker("/game.js", { type: "module" });
      await rpc("game", {}, stale);
      await rpc("new", {});
      const rejected = await rpc("new", {}, stale).then(
        () => false,
        () => true,
      );
      stale.terminate();
      if (!rejected) throw Error("Replaced a newer save from a stale tab");
      const checks = [];
      for (const [players, expanded, bot] of [
        [2, false, "auto"],
        [2, true, "v5"],
        [4, false, "v4"],
        [3, true, "auto"],
        [4, true, "heuristic"],
      ] as const) {
        let game = await rpc<Game>("new", {
          players,
          extensions: expanded ? sets : [],
          bot,
          rules: { achievements: 1, maxAge: 3 },
        });
        for (let step = 0; step < 500 && !game.view.status.finished; step++) {
          const actions = game.legalActions;
          const a = actions[0];
          const selected =
            a?.type === "answer"
              ? a.choice.options
                  .filter((o) => o.enabled)
                  .slice(0, a.choice.min)
                  .map((o) => o.id)
              : undefined;
          const index = a
            ? Math.max(
                0,
                actions.findIndex((a) => a.type === "achieve" || a.type === "draw"),
              )
            : -1;
          game = await rpc<Game>("move", {
            matchId: game.view.matchId,
            seq: game.streamSeq,
            index,
            selected,
          });
          if (game.view.piles.some((p) => p.seat !== "you" && p.zone === "hand" && p.cards?.length))
            throw Error("Hidden hand leaked");
        }
        if (!game.summary || !game.view.status.finished) throw Error("Game incomplete");
        const stats = await rpc<{ model: string; runs: number }>("stats");
        const replay = await rpc<Replay>("replay");
        if (JSON.stringify(replay.frames.at(-1)?.view.status) !== JSON.stringify(game.view.status))
          throw Error("Replay diverged");
        checks.push(stats);
      }
      worker.terminate();
      return checks;
    },
    [...extensions],
  );
  expect(results.map((x) => x.model)).toEqual([
    "v5-base",
    "v5-ultimate",
    "v4-base",
    "v4-ultimate",
    "Classic",
  ]);
  for (const stat of results) expect(stat.runs > 0).toBe(stat.model !== "Classic");
  console.log("Verified inference counts", results);
  await page.goto("/#play");
  await page.reload();
  await expect(page.locator("dialog.endgame-dialog")).toBeVisible();
  await button("Watch replay").click();
  await expect(page.locator("dialog.endgame-dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});
