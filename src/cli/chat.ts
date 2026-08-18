import { createInterface } from "node:readline/promises";
import { runClOpenWikiAgent } from "../agent/run.js";
import type { OpenWikiOutputMode, OpenWikiRunEvent } from "../types.js";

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

/**
 * Runs an interactive chat against the wiki.
 *
 * Each turn continues the same Claude Code session, so the conversation keeps
 * its history without cl-openwiki replaying it. Chat turns do not run the
 * wiki-wide OKF, Mermaid, or link passes: those belong to init and update.
 */
export async function runChat(options: ChatOptions): Promise<number> {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let sessionId: string | undefined;
  let pending = options.firstMessage;

  process.stdout.write(
    `cl-openwiki chat — ${options.runtimeRoot}\nType a question, or Ctrl-D to exit.\n`,
  );

  try {
    for (;;) {
      const message = pending ?? (await readline.question("\n> ")).trim();
      pending = undefined;

      if (!message) continue;
      if (message === "/exit" || message === "/quit") return 0;

      const result = await runClOpenWikiAgent("chat", {
        outputMode: options.outputMode,
        cwd: options.runtimeRoot,
        language: options.language,
        modelId: options.modelId,
        userMessage: message,
        debug: options.debug,
        resumeSessionId: sessionId,
        onEvent: renderChatEvent,
      });

      sessionId = result.sessionId ?? sessionId;
      process.stdout.write("\n");
    }
  } catch (error) {
    // A closed stdin (Ctrl-D) ends the session rather than failing the process.
    if (isClosedInput(error)) return 0;
    throw error;
  } finally {
    readline.close();
  }
}

/** Whether an error just means the user closed the input stream. */
function isClosedInput(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("closed") || error.name === "AbortError")
  );
}

/** Streams assistant text and a compact line per tool call. */
function renderChatEvent(event: OpenWikiRunEvent): void {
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
