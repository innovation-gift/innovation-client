import * as engine from "@innovation/engine";
import { CardTable } from "../../innobot/src/cards.ts";
import {
  buildPendingChoiceDecision,
  buildTopActionDecision,
  type DecisionPoint,
  getForcedPendingAnswer,
} from "../../innobot/src/choices.ts";
import {
  CARD_CTX_DIM,
  type EncodedDecision,
  encodeDecision,
  GLOBAL_DIM,
  MAX_CARD_TOKENS,
  MAX_SEATS,
  SEAT_DIM,
} from "../../innobot/src/encoder.ts";
import { SeatEventMemory } from "../../innobot/src/memory.ts";
import { CoreNoOpDogmaProber } from "../../innobot/src/noop_probe_core.ts";
import type * as Ort from "onnxruntime-web/wasm";
import type { BotGeneration, Seat, Snapshot } from "../src/model";
import type { BotChoiceResult } from "../src/classic";

type Runtime = typeof Ort;
export type Turn = {
  seat: Seat;
  turn: number;
  action?: engine.Action;
  selected?: string[];
  line?: string;
};
type Model = {
  name: string;
  session: Ort.InferenceSession;
  ort: Runtime;
  cards: CardTable;
  probe: CoreNoOpDogmaProber;
};
let loaded: Model | undefined;
const runtime = "/ort.wasm.min.mjs";
export async function releaseModel() {
  const previous = loaded;
  loaded = undefined;
  await previous?.session.release();
}

async function load(name: string): Promise<Model> {
  if (loaded?.name === name) return loaded;
  const ort: Runtime = await import(runtime);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("/", location.href).href;
  const cards = loaded?.cards ?? new CardTable(await (await fetch("/features.json")).json());
  await releaseModel();
  const session = await ort.InferenceSession.create(`/${name}.onnx`, { executionProviders: ["wasm"] });
  loaded = { name, session, ort, cards, probe: new CoreNoOpDogmaProber(cards, engine) };
  return loaded;
}

export function modelName(generation: BotGeneration, players: number, expanded: boolean) {
  if (generation === "heuristic") return "Classic";
  const version = generation === "auto" ? (players === 2 ? "v5" : "v4") : generation;
  return version + (expanded ? "-ultimate" : "-base");
}

// The exported models expect a dynamic choice dimension, including multi-select prompts.
async function infer({ ort, session }: Model, e: EncodedDecision) {
  const c = e.numChoices;
  const dims: Record<string, number[]> = {
    state_globals: [GLOBAL_DIM],
    state_seats: [MAX_SEATS, SEAT_DIM],
    state_cards_id: [MAX_CARD_TOKENS],
    state_cards_feat: [MAX_CARD_TOKENS, CARD_CTX_DIM],
    state_cards_mask: [MAX_CARD_TOKENS],
    choice_card_id: [c],
    choice_endorse_card_id: [c],
    choice_feat: [c, e.choiceDim],
    choice_mask: [c],
    choice_prompt_bucket: [1],
    choice_option_bucket: [c],
  };
  const tensors: Record<string, Ort.Tensor> = {};
  for (const [key, shape] of Object.entries(dims)) {
    const data = e[key as keyof EncodedDecision];
    if (!(data instanceof Int32Array || data instanceof Float32Array))
      throw Error(`Invalid tensor ${key}`);
    tensors[key] = new ort.Tensor(data, [1, ...shape]);
  }
  let output: Record<string, Ort.Tensor> = {};
  try {
    output = await session.run(tensors);
    const logits = output.logits?.data;
    if (
      !(logits instanceof Float32Array) ||
      logits.length < c ||
      !logits.subarray(0, c).every(Number.isFinite)
    )
      throw Error("Invalid neural scores");
    let best = 0;
    for (let i = 1; i < c; i++) if (logits[i] > logits[best]) best = i;
    return best;
  } finally {
    for (const input of Object.values(tensors)) input.dispose();
    for (const tensor of Object.values(output)) tensor.dispose();
  }
}

export async function neuralMove(
  name: string,
  snapshot: Snapshot,
  rules: engine.Ruleset,
  turns: Turn[],
): Promise<BotChoiceResult & { runs: number }> {
  const { legalActions: actions, view } = snapshot;
  const seat = view.viewer;
  const visible = view as unknown as engine.KernelView;
  const memory = new SeatEventMemory(seat);
  let root: engine.Action | null = null;
  for (const step of turns) {
    if (step.seat !== seat || !step.action) continue;
    root = step.action;
    memory.onCommittedAction(
      {
        type: root.type,
        seat,
        card: typeof root.card === "string" ? root.card : undefined,
        color: typeof root.color === "string" ? root.color : undefined,
      },
      step.turn,
    );
  }
  let runs = 0;
  async function pick(decision: DecisionPoint) {
    if (decision.candidates.length <= 1) return 0;
    const model = await load(name);
    const profile = name.startsWith("v5") ? "v5" : "v4";
    const probe = model.probe;
    const check = (a: Record<string, unknown>) =>
      profile === "v5"
        ? probe.probeDogma(rules, visible, a, seat)
        : probe.isProvablyNoOp(rules, visible, a, seat);
    const encoded = encodeDecision(
      visible,
      decision,
      model.cards,
      memory,
      decision.isPending ? undefined : check,
      profile,
    );
    const index = await infer(model, encoded);
    runs++;
    return index;
  }
  const first = actions[0];
  if (first?.type === "answer") {
    const choice = first.choice as engine.PendingChoice;
    const forced = getForcedPendingAnswer(choice);
    if (forced) return { index: 0, selected: forced, runs };
    const selected: string[] = [];
    while (selected.length < choice.max) {
      const decision = buildPendingChoiceDecision(choice, root, selected);
      const option = decision.candidates[await pick(decision)];
      if (option?.kind !== "option" || option.isDone) break;
      selected.push(option.optionId);
    }
    if (selected.length < choice.min) throw Error("Incomplete bot choice");
    return { index: 0, selected, runs };
  }
  const index = await pick(buildTopActionDecision(seat, actions));
  return { index, runs };
}
