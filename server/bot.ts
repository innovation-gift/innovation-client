import { type BotChoiceResult, choose } from "../src/classic";
export { type BotChoiceResult, choose } from "../src/classic";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { BotGeneration, Catalog, Snapshot } from "../src/model";

export interface BotChooseContext {
  extensions?: readonly string[];
  matchId?: string;
  generation?: BotGeneration;
}

export type BotChooser = (
  snapshot: Snapshot,
  catalog: Catalog,
  context?: BotChooseContext,
) => Promise<BotChoiceResult> | BotChoiceResult;

export interface BotRuntimeInfo {
  mode: "neural" | "heuristic";
  baseModel: string | null;
  ultimateModel: string | null;
  baseLabel?: string | null;
  ultimateLabel?: string | null;
  base2pModel?: string | null;
  ultimate2pModel?: string | null;
  base2pLabel?: string | null;
  ultimate2pLabel?: string | null;
  noopProbeActive?: boolean;
  reason?: string;
}

export interface BotHandle {
  choose: BotChooser;
  clearMatch(matchId: string): void;
  close(): Promise<void>;
  readonly info: BotRuntimeInfo;
}

interface InnobotAdapterLike {
  readonly models: {
    base: string | null;
    ultimate: string | null;
    baseLabel?: string | null;
    ultimateLabel?: string | null;
    base2p?: string | null;
    ultimate2p?: string | null;
    base2pLabel?: string | null;
    ultimate2pLabel?: string | null;
  };
  readonly noopProbeActive?: boolean;
  choose(
    snapshot: { view: unknown; legalActions: readonly unknown[] },
    opts?: { extensions?: readonly string[]; matchId?: string; generation?: "auto" | "v5" | "v4" },
  ): Promise<{ index: number; selected?: string[]; model: string }>;
  clearMatch(matchId: string): void;
  close(): Promise<void>;
}

interface InnobotModuleLike {
  createServerBotAdapter?: (opts?: {
    modelsDir?: string;
    cardsPath?: string;
    innovationRoot?: string;
    pluginPack?: string;
    intraOpNumThreads?: number;
  }) => Promise<InnobotAdapterLike>;
}

function heuristicHandle(reason: string): BotHandle {
  return {
    choose: (snapshot, catalog) => choose(snapshot, catalog),
    clearMatch: () => {},
    close: async () => {},
    info: { mode: "heuristic", baseModel: null, ultimateModel: null, reason },
  };
}

/**
 * Loads the optional `innobot` ONNX neural bot adapter (`v1-base` for base-only matches,
 * `v2-ultimate` for expansion matches). Falls back cleanly to the built-in heuristic bot
 * if `INNOBOT_ENABLED=0`, `INNOBOT_DIR` is absent, or ONNX models/runtime are unavailable.
 */
export async function loadBotChooser(options?: {
  root?: string;
  pluginPack?: string;
  innobotDir?: string;
  modelsDir?: string;
  enabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
}): Promise<BotHandle> {
  const env = options?.env ?? process.env;
  const enabled = options?.enabled ?? env.INNOBOT_ENABLED !== "0";
  if (!enabled) return heuristicHandle("disabled via INNOBOT_ENABLED=0");

  const innovationRoot = resolve(options?.root ?? env.INNOVATION_ROOT?.trim() ?? "../innovation");
  const pluginPack = resolve(
    options?.pluginPack ?? env.PLUGIN_PACK?.trim() ?? resolve(innovationRoot, "../innovation-plugins"),
  );
  const innobotDir = resolve(
    options?.innobotDir ?? env.INNOBOT_DIR?.trim() ?? resolve(innovationRoot, "../innobot"),
  );
  const adapterPath = resolve(innobotDir, "src/adapter.ts");
  if (!existsSync(adapterPath)) {
    return heuristicHandle(`adapter not found at ${adapterPath}`);
  }

  try {
    const mod = (await import(pathToFileURL(adapterPath).href)) as InnobotModuleLike;
    if (typeof mod.createServerBotAdapter !== "function") {
      return heuristicHandle(`createServerBotAdapter missing in ${adapterPath}`);
    }
    const modelsDir = resolve(
      options?.modelsDir ?? env.INNOBOT_MODELS_DIR?.trim() ?? resolve(innobotDir, "models"),
    );
    const cardsPath = resolve(innobotDir, "src/data/cards_features.json");
    const adapter = await mod.createServerBotAdapter({
      modelsDir,
      cardsPath,
      innovationRoot,
      pluginPack,
      intraOpNumThreads: 1,
    });
    let fallbackLogged = false;
    return {
      choose: async (snapshot, catalog, context) => {
        if (context?.generation === "heuristic") {
          return choose(snapshot, catalog);
        }
        try {
          const res = await adapter.choose(
            {
              view: snapshot.view,
              legalActions: snapshot.legalActions as readonly unknown[],
            },
            {
              extensions: context?.extensions,
              matchId: context?.matchId,
              generation: context?.generation ?? "auto",
            },
          );
          return { index: res.index, selected: res.selected };
        } catch (err) {
          if (!fallbackLogged) {
            fallbackLogged = true;
            console.error(
              "innobot inference error (falling back to heuristic):",
              err instanceof Error ? err.message : String(err),
            );
          }
          return choose(snapshot, catalog);
        }
      },
      clearMatch: (matchId) => adapter.clearMatch(matchId),
      close: () => adapter.close(),
      info: {
        mode: "neural",
        baseModel: adapter.models.base,
        ultimateModel: adapter.models.ultimate,
        baseLabel: adapter.models.baseLabel ?? null,
        ultimateLabel: adapter.models.ultimateLabel ?? null,
        base2pModel: adapter.models.base2p ?? null,
        ultimate2pModel: adapter.models.ultimate2p ?? null,
        base2pLabel: adapter.models.base2pLabel ?? null,
        ultimate2pLabel: adapter.models.ultimate2pLabel ?? null,
        noopProbeActive: Boolean(adapter.noopProbeActive),
      },
    };
  } catch (err) {
    return heuristicHandle(err instanceof Error ? err.message : String(err));
  }
}
