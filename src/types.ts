/** The three run shapes cl-openwiki supports, matching OpenWiki's contract. */
export type OpenWikiCommand = "chat" | "init" | "update";

/** Where a run writes: a repository `openwiki/` tree, or a local personal wiki. */
export type OpenWikiOutputMode = "local-wiki" | "repository";

/** Whether a recorded run finished or was cut short. */
export type UpdateRunStatus = "complete" | "interrupted";

/** Contents of `<wiki>/.last-update.json`. */
export type UpdateMetadata = {
  updatedAt: string;
  command: OpenWikiCommand;
  gitHead?: string;
  model: string;
  status?: UpdateRunStatus;
  language?: string;
};

/** Prior-run facts handed to the prompt assembler. */
export type RunContext = {
  lastUpdate: UpdateMetadata | null;
  language?: string;
  wikiGoal?: string;
};

/** Progress events emitted while a run streams. */
export type OpenWikiRunEvent =
  | { type: "text"; text: string; source?: "main" | "subgraph" }
  | {
      type: "tool_start";
      id: string;
      name: string;
      call: string;
      input: unknown;
    }
  | { type: "tool_end"; id: string; name: string; status: "error" | "finished" }
  | { type: "debug"; message: string };

/** Options for one run. */
export type OpenWikiRunOptions = {
  debug?: boolean;
  language?: string | null;
  modelId?: string | null;
  onEvent?: (event: OpenWikiRunEvent) => void;
  outputMode?: OpenWikiOutputMode;
  userMessage?: string | null;
  cwd?: string;
  maxTurns?: number;
  /** Claude Code session to continue, for a multi-turn chat. */
  resumeSessionId?: string;
};

/** What a finished run reports back to the CLI. */
export type OpenWikiRunResult = {
  command: OpenWikiCommand;
  model: string;
  skipped?: boolean;
  text: string;
  costUsd?: number;
  numTurns?: number;
  /** Session this run used, so a chat can continue it on the next turn. */
  sessionId?: string;
};
