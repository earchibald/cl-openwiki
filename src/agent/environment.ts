import { cp, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pluginDir } from "../config/constants.js";
import { ensureHome } from "../config/home.js";
import { CL_OPENWIKI_VERSION } from "../version.js";

const bundledSkillsDir = fileURLToPath(
  new URL("../../skills", import.meta.url),
);

/**
 * Materializes cl-openwiki's bundled skills as a local Claude Code plugin.
 *
 * A plugin is used rather than the target repository's `.claude/skills` so a
 * run never writes into the user's project, and rather than `~/.claude/skills`
 * so it never edits the user's own Claude Code configuration. The plugin lives
 * under the cl-openwiki home and is rebuilt on every run, so a package upgrade
 * cannot leave a stale skill behind.
 *
 * Returns the plugin directory, or `undefined` when no skills are bundled.
 */
export async function syncSkillPlugin(): Promise<string | undefined> {
  await ensureHome();

  let skills: string[];
  try {
    skills = (await readdir(bundledSkillsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return undefined;
  }

  if (skills.length === 0) return undefined;

  // Stage beside the target and swap, so a crash mid-copy cannot leave the
  // plugin half-written and two concurrent runs cannot collide.
  const staging = `${pluginDir}.staging-${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(path.join(staging, ".claude-plugin"), { recursive: true });

  await writeFile(
    path.join(staging, ".claude-plugin", "plugin.json"),
    `${JSON.stringify(
      {
        name: "cl-openwiki",
        version: CL_OPENWIKI_VERSION,
        description: "Skills bundled with cl-openwiki for wiki generation.",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  await cp(bundledSkillsDir, path.join(staging, "skills"), { recursive: true });

  const displaced = `${pluginDir}.old-${process.pid}`;
  await rename(pluginDir, displaced).catch(() => undefined);
  await rename(staging, pluginDir);
  await rm(displaced, { recursive: true, force: true });

  return pluginDir;
}

/**
 * Environment for the spawned Claude Code process.
 *
 * cl-openwiki exists to run on a Claude subscription, so a stray
 * `ANTHROPIC_API_KEY` in the shell is removed by default: leaving it set would
 * silently bill the run to the API instead. Set
 * `CL_OPENWIKI_ALLOW_API_KEY=true` to keep whatever the shell provides.
 */
export function createRunEnv(): Record<string, string | undefined> {
  const env = { ...process.env } as Record<string, string | undefined>;

  if (process.env.CL_OPENWIKI_ALLOW_API_KEY === "true") return env;

  for (const key of [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
  ]) {
    delete env[key];
  }

  return env;
}
