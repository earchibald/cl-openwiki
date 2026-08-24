import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCapabilityNotice } from "../agent/capabilities.js";
import { createRunEnv, syncSkillPlugin } from "../agent/environment.js";
import { GUARD_HOOK_COMMAND } from "../agent/guard-hook.js";
import { OpenWikiIgnore } from "../agent/openwiki-ignore.js";
import { createChatContext, createSystemPrompt } from "../agent/prompt.js";
import { createSubagents } from "../agent/subagents.js";
import { ALLOWED_TOOLS, DEFAULT_MODEL } from "../agent/tools.js";
import { createRunContext } from "../agent/utils.js";
import type { OpenWikiOutputMode } from "../types.js";

/** Inputs for one chat session. */
export type ChatOptions = {
  outputMode: OpenWikiOutputMode;
  runtimeRoot: string;
  language?: string;
  modelId?: string;
  debug: boolean;
  /** First message, when one was passed on the command line. */
  firstMessage?: string;
};

/** A fully resolved `claude` invocation, before it is spawned. */
export type ChatInvocation = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
};

/**
 * Runs an interactive chat against the wiki.
 *
 * Chat hands the session to the Claude Code CLI itself rather than driving the
 * Agent SDK, so the user gets that program's editor, history, resume, slash
 * commands, and permission prompts instead of a bare readline loop. Nothing is
 * lost by doing so: a chat turn is the one command that owns no wiki-wide pass,
 * so there is no prepare/snapshot/finalize work to wrap around the loop. What
 * cl-openwiki contributes — the prompts, the sub-agents, the skill plugin, the
 * scrubbed environment, and the write boundary — is expressed as CLI flags and
 * a generated settings file instead of as SDK options.
 */
export async function runChat(options: ChatOptions): Promise<number> {
  const invocation = await createChatInvocation(options);
  return spawnClaude(invocation);
}

/**
 * Assembles the `claude` invocation for one chat session.
 *
 * Separated from the spawn so a test can assert the boundary is present
 * without starting a model session.
 */
export async function createChatInvocation(
  options: ChatOptions,
): Promise<ChatInvocation> {
  const { outputMode, runtimeRoot } = options;

  const openWikiIgnore =
    outputMode === "repository"
      ? await OpenWikiIgnore.load(runtimeRoot)
      : new OpenWikiIgnore([]);

  const context = await createRunContext(
    runtimeRoot,
    outputMode,
    options.language,
  );

  const pluginPath = await syncSkillPlugin();
  const agents = createSubagents("chat", outputMode);

  const systemPrompt = [
    createSystemPrompt("chat", outputMode, context.language, openWikiIgnore),
    createCapabilityNotice(outputMode),
    createChatContext(context, outputMode, runtimeRoot),
  ]
    .filter(Boolean)
    .join("\n\n");

  const args = [
    "--model",
    options.modelId ?? DEFAULT_MODEL,
    "--system-prompt",
    systemPrompt,
    "--allowed-tools",
    ALLOWED_TOOLS.join(","),
    // A documentation chat has to be reproducible, so it does not inherit the
    // user's CLAUDE.md, project settings, or personal agents. The generated
    // settings below carry everything the session is allowed to know.
    "--setting-sources",
    "",
    "--settings",
    JSON.stringify(createChatSettings(options)),
    "--name",
    "cl-openwiki",
  ];

  if (pluginPath) args.push("--plugin-dir", pluginPath);
  if (Object.keys(agents).length > 0) {
    args.push("--agents", JSON.stringify(agents));
  }
  if (options.debug) args.push("--debug");
  if (options.firstMessage) args.push(options.firstMessage);

  return {
    command: resolveClaudeExecutable(),
    args,
    cwd: runtimeRoot,
    env: createRunEnv(),
  };
}

/**
 * Settings that carry the write boundary into the spawned session.
 *
 * The guard cannot be an in-process callback here, so it becomes a PreToolUse
 * hook that re-enters this package. `permissionDecision: "deny"` from a hook is
 * binding regardless of `--allowed-tools`, which is the same reason the SDK
 * path uses a hook rather than `canUseTool`.
 */
export function createChatSettings(options: ChatOptions): unknown {
  return {
    hooks: {
      PreToolUse: [
        {
          matcher: "*",
          hooks: [
            {
              type: "command",
              command: guardHookCommand(options),
            },
          ],
        },
      ],
    },
  };
}

/**
 * The shell command Claude Code runs before each tool call.
 *
 * Resolved from this module's own location rather than from a `cl-openwiki` on
 * PATH, so a chat started from a checkout and one started from a global install
 * both reach the guard that shipped with them. A hook that fails to start is
 * treated as a non-blocking error by Claude Code — the tool call proceeds — so
 * the command must not depend on how this process itself was launched.
 */
function guardHookCommand(options: ChatOptions): string {
  const parts = [
    process.execPath,
    ...guardHookEntry(),
    GUARD_HOOK_COMMAND,
    "--root",
    options.runtimeRoot,
    "--mode",
    options.outputMode,
  ];

  return parts.map(shellQuote).join(" ");
}

/**
 * The interpreter arguments that run this package's CLI entry point.
 *
 * Normally that is the built `cli.js` beside this module. Running from source
 * leaves a `cli.ts` there instead, which needs whatever loader started this
 * process, so that case reuses the current `execArgv`.
 */
export function guardHookEntry(): string[] {
  const built = fileURLToPath(new URL("cli.js", import.meta.url));
  if (existsSync(built)) return [built];

  const source = fileURLToPath(new URL("cli.ts", import.meta.url));
  if (existsSync(source)) return [...process.execArgv, source];

  return [...process.execArgv, process.argv[1] ?? built];
}

/** Quotes one argument for the shell Claude Code runs hooks through. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_/.:=-]+$/u.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Locates the Claude Code CLI, allowing an explicit override. */
function resolveClaudeExecutable(): string {
  return process.env.CL_OPENWIKI_CLAUDE_PATH || "claude";
}

/** Runs the CLI on this process's terminal and reports its exit code. */
function spawnClaude(invocation: ChatInvocation): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: invocation.env,
      stdio: "inherit",
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        reject(
          new Error(
            `Claude Code was not found on PATH as \`${invocation.command}\`. Install it, or set CL_OPENWIKI_CLAUDE_PATH to its location.`,
          ),
        );
        return;
      }
      reject(error);
    });

    child.on("close", (code, signal) => {
      resolve(signal ? 1 : (code ?? 0));
    });
  });
}
