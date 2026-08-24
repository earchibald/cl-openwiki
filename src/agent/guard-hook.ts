import path from "node:path";
import type { HookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import type { OpenWikiOutputMode } from "../types.js";
import { decideToolCall, toHookOutput } from "./guard.js";
import { OpenWikiIgnore } from "./openwiki-ignore.js";

/**
 * The PreToolUse boundary, as a standalone process.
 *
 * An interactive chat is the real Claude Code CLI, not an SDK `query`, so the
 * guard cannot be an in-process callback there. Claude Code invokes this
 * subcommand once per tool call, hands it the hook payload on stdin, and reads
 * the decision back on stdout. The decision itself still comes from
 * {@link decideToolCall}, so both entry points share one boundary.
 */
export const GUARD_HOOK_COMMAND = "__guard-hook";

/** Inputs the hook subcommand needs to rebuild the boundary. */
export type GuardHookArgs = {
  runtimeRoot: string;
  outputMode: OpenWikiOutputMode;
};

/** Reads `--root` and `--mode` off the hook subcommand's argv. */
export function parseGuardHookArgs(argv: readonly string[]): GuardHookArgs {
  let runtimeRoot = process.cwd();
  let outputMode: OpenWikiOutputMode = "repository";

  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root" && argv[index + 1]) {
      runtimeRoot = argv[index + 1]!;
      index += 1;
    } else if (argv[index] === "--mode" && argv[index + 1]) {
      outputMode =
        argv[index + 1] === "local-wiki" ? "local-wiki" : "repository";
      index += 1;
    }
  }

  return { runtimeRoot: path.resolve(runtimeRoot), outputMode };
}

/**
 * Decides one tool call from a raw hook payload.
 *
 * A payload that cannot be parsed allows the call rather than denying it: the
 * hook is a boundary on paths, not an availability check, and a malformed
 * payload carries no path to refuse.
 */
export async function runGuardHook(
  argv: readonly string[],
  payload: string,
): Promise<HookJSONOutput> {
  const { runtimeRoot, outputMode } = parseGuardHookArgs(argv);

  let event: { tool_name?: unknown; tool_input?: unknown };
  try {
    event = JSON.parse(payload) as typeof event;
  } catch {
    return toHookOutput({ behavior: "allow" });
  }

  if (typeof event.tool_name !== "string") {
    return toHookOutput({ behavior: "allow" });
  }

  const openWikiIgnore =
    outputMode === "repository"
      ? await OpenWikiIgnore.load(runtimeRoot)
      : new OpenWikiIgnore([]);

  const input = (event.tool_input ?? {}) as Record<string, unknown>;

  return toHookOutput(
    decideToolCall(
      { runtimeRoot, outputMode, openWikiIgnore },
      event.tool_name,
      input,
    ),
  );
}

/** Collects stdin, which Claude Code closes after writing the payload. */
export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
