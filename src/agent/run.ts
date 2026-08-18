import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { localWikiDir } from "../config/constants.js";
import type {
  OpenWikiCommand,
  OpenWikiRunEvent,
  OpenWikiRunOptions,
  OpenWikiRunResult,
} from "../types.js";
import { createCapabilityNotice } from "./capabilities.js";
import { createRunEnv, syncSkillPlugin } from "./environment.js";
import {
  finalizeWiki,
  prepareWiki,
  snapshotWiki,
  type FinalizeOptions,
} from "./finalize.js";
import { createToolGuard } from "./guard.js";
import { OpenWikiIgnore } from "./openwiki-ignore.js";
import { createSystemPrompt, createUserPrompt } from "./prompt.js";
import { createSubagents } from "./subagents.js";
import {
  createRunContext,
  getUpdateNoopStatus,
  persistRunMetadataIfChanged,
  removeTemporaryPlanFile,
  shouldCheckUpdateNoop,
} from "./utils.js";

/** Default model alias. Resolved by Claude Code against the active account. */
const DEFAULT_MODEL = "opus";

/**
 * Tools the wiki agent may use.
 *
 * Deliberately narrow: everything the OpenWiki prompts ask for, and nothing
 * that would let a documentation run reach the network or the user's other
 * projects. Writes are bounded further by {@link createToolGuard}.
 */
const ALLOWED_TOOLS = [
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "Bash",
  "Task",
  "TodoWrite",
  "Skill",
];

/**
 * Runs one cl-openwiki documentation run through Claude Code.
 *
 * The agent loop, model access, and billing all belong to the Claude Code
 * process this spawns, so a run uses whatever the user is already signed in
 * with — a Claude subscription included. Everything around the loop is
 * OpenWiki's: its prompts, its sub-agents, its write boundary, and its
 * deterministic OKF, Mermaid, and link passes.
 */
export async function runClOpenWikiAgent(
  command: OpenWikiCommand,
  options: OpenWikiRunOptions = {},
): Promise<OpenWikiRunResult> {
  const outputMode = options.outputMode ?? "repository";
  const runtimeRoot =
    options.cwd ?? (outputMode === "local-wiki" ? localWikiDir : process.cwd());
  const model = options.modelId ?? DEFAULT_MODEL;

  const openWikiIgnore =
    outputMode === "repository"
      ? await OpenWikiIgnore.load(runtimeRoot)
      : new OpenWikiIgnore([]);

  const context = await createRunContext(
    runtimeRoot,
    outputMode,
    options.language,
  );

  if (
    command === "update" &&
    outputMode === "repository" &&
    shouldCheckUpdateNoop(options)
  ) {
    const status = await getUpdateNoopStatus(
      runtimeRoot,
      openWikiIgnore,
      options.language,
    );

    if (status.shouldSkip) {
      await persistRunMetadataIfChanged(
        command,
        runtimeRoot,
        status.model,
        outputMode,
        "",
        "complete",
        status.language,
      );

      return { command, model: status.model, skipped: true, text: "" };
    }

    emit(options, {
      type: "debug",
      message: `update proceeding: ${status.reason}`,
    });
  }

  const finalizeOptions: FinalizeOptions = {
    runtimeRoot,
    outputMode,
    language: context.language,
    now: new Date().toISOString(),
  };

  // A chat turn answers a question; it does not own a wiki rebuild. Running the
  // migrate/index/link passes on every turn would be slow and would rewrite
  // pages the user never asked about, so they are reserved for init and update.
  const owningWiki = command !== "chat";

  if (owningWiki) await prepareWiki(finalizeOptions);
  const before = owningWiki
    ? await snapshotWiki(finalizeOptions)
    : new Map<string, string>();

  const pluginPath = await syncSkillPlugin();

  const notice = createCapabilityNotice(outputMode);
  const systemPrompt = [
    createSystemPrompt(command, outputMode, context.language, openWikiIgnore),
    notice,
  ]
    .filter(Boolean)
    .join("\n\n");
  const prompt = createUserPrompt(
    command,
    context,
    options.userMessage ?? null,
    outputMode,
    runtimeRoot,
  );

  const sdkOptions: Options = {
    cwd: runtimeRoot,
    model,
    systemPrompt,
    allowedTools: ALLOWED_TOOLS,
    agents: createSubagents(command, outputMode),
    hooks: createToolGuard({ runtimeRoot, outputMode, openWikiIgnore }),
    env: createRunEnv(),
    // The run must not inherit the user's CLAUDE.md, project settings, or
    // personal agents: a documentation run has to be reproducible and is
    // driven entirely by the prompts assembled above.
    settingSources: [],
    permissionMode: "default",
    ...(options.resumeSessionId ? { resume: options.resumeSessionId } : {}),
    ...(pluginPath
      ? { plugins: [{ type: "local" as const, path: pluginPath }] }
      : {}),
    ...(options.maxTurns ? { maxTurns: options.maxTurns } : {}),
    ...(options.debug
      ? {
          stderr: (data: string) =>
            emit(options, { type: "debug", message: data }),
        }
      : {}),
  };

  let status: "complete" | "interrupted" = "interrupted";
  let text = "";
  let costUsd: number | undefined;
  let numTurns: number | undefined;
  let sessionId: string | undefined;

  try {
    for await (const message of query({ prompt, options: sdkOptions })) {
      const event = toRunEvent(message);
      if (event) emit(options, event);

      if ("session_id" in message && typeof message.session_id === "string") {
        sessionId = message.session_id;
      }

      if (message.type === "result") {
        numTurns = message.num_turns;
        costUsd = message.total_cost_usd;
        if (message.subtype === "success") {
          text = message.result;
          status = "complete";
        } else {
          throw new Error(
            `Claude Code ended the run without a result (${message.subtype}).`,
          );
        }
      }
    }
  } finally {
    if (owningWiki) {
      // Finalization runs even on an interrupted run so a partial wiki is left
      // OKF-conformant and its broken links are recorded for the next update.
      await finalizeWiki(finalizeOptions, before);
      await removeTemporaryPlanFile(runtimeRoot, outputMode);
      await persistRunMetadataIfChanged(
        command,
        runtimeRoot,
        model,
        outputMode,
        "",
        status,
        context.language,
      );
    }
  }

  return { command, model, text, costUsd, numTurns, sessionId };
}

/** Projects one SDK message onto cl-openwiki's progress event shape. */
function toRunEvent(message: SDKMessage): OpenWikiRunEvent | null {
  if (message.type !== "assistant") return null;

  const blocks = message.message.content;
  if (!Array.isArray(blocks)) return null;

  for (const block of blocks) {
    if (block.type === "text" && block.text.trim()) {
      return {
        type: "text",
        text: block.text,
        source: message.parent_tool_use_id ? "subgraph" : "main",
      };
    }

    if (block.type === "tool_use") {
      return {
        type: "tool_start",
        id: block.id,
        name: block.name,
        call: formatToolCall(block.name, block.input),
        input: block.input,
      };
    }
  }

  return null;
}

/** Renders a one-line label for a tool call. */
function formatToolCall(name: string, input: unknown): string {
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    const summary =
      record.file_path ?? record.path ?? record.pattern ?? record.command;
    if (typeof summary === "string") return `${name}(${summary})`;
  }

  return `${name}()`;
}

function emit(options: OpenWikiRunOptions, event: OpenWikiRunEvent): void {
  options.onEvent?.(event);
}
