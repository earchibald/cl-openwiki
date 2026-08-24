#!/usr/bin/env node
import path from "node:path";
import { runClOpenWikiAgent } from "../agent/run.js";
import { localWikiDir, OPEN_WIKI_DIR } from "../config/constants.js";
import { ensureHome } from "../config/home.js";
import type { OpenWikiRunEvent } from "../types.js";
import { runChat } from "./chat.js";
import {
  GUARD_HOOK_COMMAND,
  readStdin,
  runGuardHook,
} from "../agent/guard-hook.js";
import { CL_OPENWIKI_VERSION } from "../version.js";
import { exportStaticVisualizer } from "../visualize/static-export.js";
import { runVisualizeServer } from "../visualize/server.js";
import {
  getHelpText,
  parseCommand,
  type RunInvocation,
  type VisualizeInvocation,
} from "./commands.js";

async function main(): Promise<number> {
  const argv = process.argv.slice(2);

  // An internal subcommand, not part of the CLI surface: an interactive chat
  // registers it as Claude Code's PreToolUse hook, so the write boundary holds
  // in a session this process does not drive. See `src/agent/guard-hook.ts`.
  if (argv[0] === GUARD_HOOK_COMMAND) {
    const decision = await runGuardHook(argv.slice(1), await readStdin());
    process.stdout.write(`${JSON.stringify(decision)}\n`);
    return 0;
  }

  const parsed = parseCommand(argv);

  switch (parsed.kind) {
    case "help":
      process.stdout.write(`${getHelpText()}\n`);
      return 0;

    case "version":
      process.stdout.write(`${CL_OPENWIKI_VERSION}\n`);
      return 0;

    case "error":
      process.stderr.write(`${parsed.message}\n`);
      return 1;

    case "visualize":
      return runVisualize(parsed.visualize);

    case "run":
      return runAgent(parsed.run);
  }
}

async function runVisualize(invocation: VisualizeInvocation): Promise<number> {
  const wikiRoot = path.resolve(
    invocation.wikiPath ?? path.join(process.cwd(), OPEN_WIKI_DIR),
  );

  if (invocation.exportDir) {
    const result = await exportStaticVisualizer({
      wikiRoot,
      outputDir: path.resolve(invocation.exportDir),
    });
    process.stdout.write(
      `Exported ${result.graph.nodes.length} nodes to ${result.outputDir}\n`,
    );
    return 0;
  }

  await runVisualizeServer({
    wikiRoot,
    port: invocation.port,
    open: invocation.open,
  });
  return 0;
}

async function runAgent(invocation: RunInvocation): Promise<number> {
  await ensureHome();

  const runtimeRoot =
    invocation.outputMode === "local-wiki" ? localWikiDir : process.cwd();

  if (invocation.dryRun) {
    process.stdout.write(
      [
        `command:    ${invocation.command}`,
        `mode:       ${invocation.outputMode}`,
        `root:       ${runtimeRoot}`,
        `model:      ${invocation.modelId ?? "opus"}`,
        `language:   ${invocation.language ?? "(inherit)"}`,
        `message:    ${invocation.message ?? "(none)"}`,
        "",
      ].join("\n"),
    );
    return 0;
  }

  // A chat with no --print and a terminal on stdin is the interactive entry
  // point, matching a bare `cl-openwiki` upstream.
  if (
    invocation.command === "chat" &&
    !invocation.print &&
    process.stdin.isTTY
  ) {
    return runChat({
      outputMode: invocation.outputMode,
      runtimeRoot,
      language: invocation.language,
      modelId: invocation.modelId,
      debug: invocation.debug,
      firstMessage: invocation.message,
    });
  }

  const result = await runClOpenWikiAgent(invocation.command, {
    outputMode: invocation.outputMode,
    cwd: runtimeRoot,
    language: invocation.language,
    modelId: invocation.modelId,
    userMessage: invocation.message,
    debug: invocation.debug,
    onEvent: invocation.print ? undefined : renderEvent,
  });

  if (result.skipped) {
    process.stdout.write("Wiki is already current; nothing to update.\n");
    return 0;
  }

  if (invocation.print) {
    process.stdout.write(`${result.text}\n`);
  } else {
    process.stdout.write(
      `\nDone in ${result.numTurns ?? 0} turns${
        result.costUsd ? ` (~$${result.costUsd.toFixed(2)})` : ""
      }.\n`,
    );
  }

  return 0;
}

/** Streams a compact progress line for one run event. */
function renderEvent(event: OpenWikiRunEvent): void {
  switch (event.type) {
    case "text":
      if (event.source !== "subgraph") process.stdout.write(event.text);
      return;

    case "tool_start":
      process.stdout.write(`\n  · ${event.call}\n`);
      return;

    case "debug":
      process.stderr.write(`${event.message}\n`);
      return;

    default:
      return;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
