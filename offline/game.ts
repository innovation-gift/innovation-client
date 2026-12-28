import * as E from "@innovation/engine";
import { createPluginPack } from "@innovation/plugins";
import { choose } from "../src/classic";
import {
  actingSeat,
  bonusPoints,
  type BotGeneration,
  type Catalog,
  type ChoiceOutcome,
  type Extension,
  type Game,
  type GameRules,
  parsePrompt,
  pile,
  type Play,
  playerName,
  type Replay,
  type Seat,
  type Snapshot,
  yourPoints,
} from "../src/model";
import {
  buildSummary,
  describeAction,
  incrementAction,
  named,
  Problem,
  rulesConfig,
  selectedBot,
  selectedRules,
  selectedSeats,
  selectExtensions,
  type StoredStats,
} from "../src/match-utils";
import { modelName, neuralMove, type Turn } from "./neural";

const pack = createPluginPack();
type Setup = {
  seats: Seat[];
  extensions: Extension[];
  rules: GameRules;
  bot: BotGeneration;
  seed: string;
  matchId: string;
};
export type Save = Setup & {
  hash: string;
  match: E.MatchRecord;
  startedAt: number;
  finishedAt?: number;
  turns: Turn[];
  lastChoice?: ChoiceOutcome;
  stats: StoredStats;
  runs: number;
};
let cached: E.Ruleset | undefined;
let lastKey = "";
function rulesFor({ seats, extensions, rules }: Setup) {
  const key = JSON.stringify([seats.length, extensions, rules]);
  if (cached && key === lastKey) return cached;
  const ids = ["base", ...extensions];
  const plugins = pack.plugins.filter((p) => ids.includes(p.manifest.id));
  if (plugins.length !== ids.length) throw Error("An expansion is missing.");
  const match = rulesConfig(rules, seats.length, extensions).config as E.ConfigLayer | undefined;
  const set = E.loadRuleset(plugins, {
    preset: extensions.length > 1 ? pack.presets?.official : undefined,
    match,
  });
  cached = set;
  lastKey = key;
  return set;
}

export function deal(input: Record<string, unknown>): Save {
  if (input.friends || input.autoplay) throw Error("This edition is for one player against bots.");
  const setup: Setup = {
    matchId: crypto.randomUUID(),
    seed: crypto.randomUUID(),
    seats: selectedSeats(input.players ?? 2),
    extensions: selectExtensions(input.extensions ?? []),
    rules: selectedRules(input.rules),
    bot: selectedBot(input.bot),
  };
  const set = rulesFor(setup);
  return {
    ...setup,
    hash: set.hash,
    match: E.startMatch(set, setup).match,
    startedAt: Date.now(),
    turns: [],
    stats: {},
    runs: 0,
  };
}

function snapshot(save: Save, seat: Seat): Snapshot {
  const rules = rulesFor(save);
  if (rules.hash !== save.hash) throw Error("This save needs a different rules version.");
  const { match, turns } = save;
  const view = E.matchView(rules, match, seat);
  return {
    view: view as unknown as Snapshot["view"],
    legalActions: E.matchLegal(rules, match, seat) as unknown as Snapshot["legalActions"],
    version: match.committed.version,
    streamSeq: turns.length,
    resolution: match.open
      ? { resolutionId: save.matchId, choiceIndex: match.open.pending.index }
      : null,
  };
}

export function current(save: Save, catalog: Catalog): Game {
  const snap = snapshot(save, "you");
  const players = Object.fromEntries(
    save.seats.map((s) => [s, { name: playerName[s], kind: s === "you" ? "human" : "bot" }]),
  );
  const history = save.turns.flatMap((t) => (t.line ? [named(t.line, players, "you")] : [])).reverse();
  const game: Game = {
    ...snap,
    players,
    history,
    extensions: save.extensions,
    rules: save.rules,
    bot: save.bot,
    moves: save.turns.length,
    lastChoice: save.lastChoice,
  };
  const scores: StoredStats["scores"] = {};
  for (const seat of save.seats) {
    const priv = seat === "you" ? snap.view : snapshot(save, seat).view;
    for (const p of snap.view.piles) {
      if (
        p.seat !== seat ||
        p.cards ||
        p.backs ||
        !p.count ||
        !["hand", "score", "forecast", "safe"].includes(p.zone)
      )
        continue;
      const ids = pile(priv, p.zone, seat).cards;
      if (ids && ids.length === p.count)
        p.backs = ids
          .map((id) => ({
            age: catalog.cards[id].age ?? catalog.cards[id].value,
            set: catalog.cards[id].set,
          }))
          .sort((a, b) => a.age - b.age || a.set.localeCompare(b.set));
    }
    if (save.finishedAt)
      scores[seat] = {
        points: yourPoints(priv, catalog),
        scoreCards: pile(priv, "score", seat).count,
        bonusPoints: bonusPoints(priv, seat, catalog),
      };
  }
  if (save.finishedAt)
    game.summary = buildSummary(save, save.seats, { ...save.stats, scores }, save.finishedAt);
  return game;
}

function apply(set: E.Ruleset, record: E.MatchRecord, t: Turn) {
  const result = t.action
    ? E.submit(set, record, t.action)
    : E.answer(set, record, t.seat, t.selected ?? []);
  const o = result.outcome;
  if (o.status === "rejected" || o.status === "voided") throw Error(`Move failed: ${o.error.code}`);
  return result.match;
}

export async function move(save: Save, play: Play, catalog: Catalog): Promise<Save> {
  if (save.finishedAt || play.matchId !== save.matchId || play.seq !== save.turns.length)
    throw new Problem("Game changed. Reload the table.");
  const human = snapshot(save, "you");
  const seat = human.legalActions.length ? "you" : actingSeat(human.view);
  if ((play.index === -1) !== (seat !== "you")) throw Error("Wait for the active player.");
  const snap = seat === "you" ? human : snapshot(save, seat);
  const set = rulesFor(save);
  const model = modelName(save.bot, save.seats.length, !!save.extensions.length);
  const choice =
    seat === "you"
      ? { ...play, runs: 0 }
      : model === "Classic"
        ? { ...choose(snap, catalog), runs: 0 }
        : await neuralMove(model, snap, set, save.turns);
  const action = snap.legalActions[choice.index];
  if (!action) throw Error("Action unavailable.");
  const line = describeAction(action, snap.view, catalog);
  const turn: Turn = { seat, turn: snap.view.store.turn.turnNumber, line: line ?? undefined };
  let lastChoice: ChoiceOutcome | undefined;
  if (action.type === "answer") {
    turn.selected = choice.selected ?? [];
    const prompt = action.choice.prompt;
    lastChoice = {
      seat,
      prompt,
      moves: save.turns.length + 1,
      skipped:
        !turn.selected.length ||
        (parsePrompt(prompt).base === "echoes.foreseen_dogma" && turn.selected[0] === "no"),
    };
  } else {
    turn.action = { ...action, seat };
  }
  const match = apply(set, save.match, turn);
  const finishedAt = match.committed.status.finished ? Date.now() : undefined;
  return {
    ...save,
    match,
    turns: [...save.turns, turn],
    stats: incrementAction(save.stats, seat, action),
    finishedAt,
    lastChoice,
    runs: save.runs + choice.runs,
  };
}

export function replay(save: Save): Replay {
  if (!save.finishedAt) throw Error("Finish the match first.");
  const set = rulesFor(save);
  let { match } = E.startMatch(set, save);
  const view = () => E.matchView(set, match, "you") as unknown as Snapshot["view"];
  const frames: Replay["frames"] = [{ view: view() }];
  let line: string | undefined;
  for (const t of save.turns) {
    if (t.line) line = t.line.replace(/@(you|bot2|bot3|bot)\b/g, (_, s: Seat) => playerName[s]);
    match = apply(set, match, t);
    if (!match.open) {
      frames.push({ view: view(), line });
      line = undefined;
    }
  }
  return { frames };
}
