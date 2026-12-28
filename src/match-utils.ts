import {
  type Action,
  type BotGeneration,
  botGenerations,
  type Catalog,
  type Extension,
  extensions,
  type GameRules,
  type MatchSummary,
  pile,
  type Player,
  promptName,
  ruleLimits,
  type Seat,
  type SeatActionCounts,
  type SeatSummary,
  seatOrder,
  type Snapshot,
} from "./model";

export type StoredSeatScore = {
  points: number;
  scoreCards: number;
  bonusPoints: number;
};
export type StoredStats = {
  actions?: Partial<Record<Seat, SeatActionCounts>>;
  scores?: Partial<Record<Seat, StoredSeatScore>>;
  finalized?: boolean;
  recorded?: boolean;
  bot?: BotGeneration;
};

export function emptyActionCounts(): SeatActionCounts {
  return { draws: 0, melds: 0, dogmas: 0, achieves: 0, showcases: 0, decrees: 0 };
}

export function incrementAction(stats: StoredStats, seat: Seat, action: Action): StoredStats {
  const key =
    action.type === "draw"
      ? "draws"
      : action.type === "meld"
        ? "melds"
        : action.type === "dogma"
          ? "dogmas"
          : action.type === "achieve"
            ? "achieves"
            : action.type === "showcase"
              ? "showcases"
              : action.type === "decree"
                ? "decrees"
                : null;
  if (!key) return stats;
  const current = { ...emptyActionCounts(), ...stats.actions?.[seat] };
  current[key] += 1;
  return {
    ...stats,
    actions: { ...stats.actions, [seat]: current },
  };
}
export function buildSummary(
  match: { startedAt: number },
  seats: Seat[],
  stats: StoredStats,
  finishedAt: number,
): MatchSummary {
  const seatSummaries: Partial<Record<Seat, SeatSummary>> = {};
  for (const seat of seats) {
    const actions = { ...emptyActionCounts(), ...stats.actions?.[seat] };
    const score = stats.scores?.[seat];
    seatSummaries[seat] = score
      ? {
          points: score.points,
          scoreCards: score.scoreCards,
          bonusPoints: score.bonusPoints,
          actions,
        }
      : { actions };
  }
  return {
    startedAt: match.startedAt || 0,
    finishedAt,
    seats: seatSummaries,
  };
}

export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code?: string,
  ) {
    super(message);
  }
}

// History is stored with seat references so every player reads it from their own seat.
export function describeAction(
  action: Action,
  view: Snapshot["view"],
  catalog: Catalog,
  seat = view.viewer,
) {
  const name = `@${seat}`;
  switch (action.type) {
    case "initial_meld":
      return `${name} chose an opening card.`;
    case "draw":
      return `${name} drew a card.`;
    case "achieve":
      return action.fromBoardColor
        ? `${name} claimed ${action.fromBoardColor} top card (Age ${action.age}).`
        : `${name} claimed Age ${action.age}.`;
    case "dogma": {
      const target =
        action.boardOwner && action.boardOwner !== seat ? ` on @${action.boardOwner}’s board` : "";
      const mod = [
        action.parley ? "Parley" : "",
        action.endorseCityColor ? "Endorse" : "",
        action.auspice ? "Auspice" : "",
      ]
        .filter(Boolean)
        .join(" + ");
      return `${name} activated ${catalog.cards[action.card].name}${target}${mod ? ` with ${mod}` : ""}.`;
    }
    case "showcase": {
      const card = pile(view, "display", seat).cards?.[0];
      return card
        ? `${name} showcased ${catalog.cards[card].name}${action.dogma ? " and activated its dogma" : ""}.`
        : `${name} resolved Showcase.`;
    }
    case "decree": {
      const decree = catalog.decrees?.[action.decreeId]?.name ?? promptName(action.decreeId);
      const holder = view.store.decrees?.[action.decreeId];
      return holder && holder !== seat
        ? `${name} returned ${decree} Decree.`
        : `${name} issued ${decree} Decree.`;
    }
    case "meld":
      return `${name} melded ${catalog.cards[action.card].name}.`;
    case "answer":
      return null;
  }
}

export function selectExtensions(input: unknown): Extension[] {
  if (
    !Array.isArray(input) ||
    new Set(input).size !== input.length ||
    input.some((id) => !extensions.includes(id))
  ) {
    throw new Problem("Choose each available extension at most once.", 400);
  }
  return extensions.filter((id) => input.includes(id));
}

export function selectedSeats(count: unknown): Seat[] {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 2 || count > seatOrder.length)
    throw new Problem("Choose 2, 3 or 4 players.", 400);
  return seatOrder.slice(0, count);
}

export function selectedBot(input: unknown): BotGeneration {
  if (input === undefined || input === null) return "auto";
  if (typeof input !== "string" || !(botGenerations as readonly string[]).includes(input)) {
    throw new Problem("Choose a valid bot generation.", 400);
  }
  return input as BotGeneration;
}

/** Checks the rules a host changed. Missing keys keep the ruleset's defaults. */
export function selectedRules(input: unknown): GameRules {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new Problem("Invalid game rules.", 400);
  const given = input as Record<string, unknown>;
  if (Object.keys(given).some((k) => !(k in ruleLimits))) throw new Problem("Invalid game rules.", 400);
  const rules: GameRules = {};
  for (const key of Object.keys(ruleLimits) as (keyof GameRules)[]) {
    const value = given[key];
    if (value === undefined || value === null) continue;
    const { min, max } = ruleLimits[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
      throw new Problem(
        key === "achievements"
          ? `Choose between ${min} and ${max} achievements to win.`
          : `Choose a highest age between ${min} and ${max}.`,
        400,
      );
    rules[key] = value;
  }
  return rules;
}

/**
 * Engine config overrides. Only changed rules are sent. Expansions normally add to the
 * achievement target, so a chosen target zeroes their additions and is the final number.
 */
export function rulesConfig(rules: GameRules, players: number, enabled: readonly Extension[] = []) {
  const config: Record<string, Record<string, unknown>> = {};
  const base: Record<string, unknown> = {};
  if (rules.maxAge !== undefined) base.ages = { max: rules.maxAge };
  if (rules.achievements !== undefined) {
    base.achievements = { targetByPlayerCount: { [String(players)]: rules.achievements } };
    for (const id of enabled) config[id] = { achievementTargetDelta: 0 };
  }
  if (Object.keys(base).length) config.base = base;
  return Object.keys(config).length ? { config: { config } } : {};
}

/** Replaces the seat references in a history line with names from the viewer's seat. */
export function named(line: string, players: Partial<Record<Seat, Player>>, viewer: Seat | null) {
  return line
    .replace(/@(you|bot2|bot3|bot)’s\b/g, (ref, seat: Seat) =>
      seat === viewer ? "your" : `${players[seat]?.name ?? ref}’s`,
    )
    .replace(/@(you|bot2|bot3|bot)\b/g, (ref, seat: Seat) => players[seat]?.name ?? ref);
}
