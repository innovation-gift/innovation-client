import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type BuildInfo, isBuildTag } from "../src/build";

function readTag(file: string) {
  if (!existsSync(file)) return undefined;
  const tag = readFileSync(file, "utf8").trim();
  if (!isBuildTag(tag)) throw Error(`Invalid build tag in ${file}`);
  return tag;
}

// Innobot runs from source. Docker stamps it before removing Git and replacing package.json.
function botTag(dir: string) {
  const staged = readTag(join(dir, "build-tag.txt"));
  if (staged) return staged;
  if (!existsSync(join(dir, "src/adapter.ts"))) return undefined;
  const pkg = join(dir, "package.json");
  if (!existsSync(pkg)) return "unknown";
  const { version } = JSON.parse(readFileSync(pkg, "utf8"));
  const revision = existsSync(join(dir, ".git"))
    ? spawnSync("git", ["describe", "--always", "--abbrev=10", "--dirty", "--match", ""], {
        cwd: dir,
        encoding: "utf8",
      }).stdout?.trim()
    : undefined;
  const tag = `${version}+${revision || "unknown"}`;
  return isBuildTag(tag) ? tag : "unknown";
}

// Read compiled packages from their actual artifacts, never from a later checkout.
export function readBuild(
  root: string,
  pack: string,
  innobotDir: string,
  externalEngine = false,
  dist = "dist",
): BuildInfo {
  return {
    client: readTag(join(dist, "build-tag.txt")) ?? "unknown",
    engine: externalEngine
      ? "external"
      : (readTag(join(root, "packages/engine/dist/build-tag.txt")) ?? "unknown"),
    plugins: externalEngine ? "external" : (readTag(join(pack, "dist/build-tag.txt")) ?? "unknown"),
    innobot: botTag(innobotDir),
    online: readTag(join(dist, "online-tag.txt")),
  };
}
