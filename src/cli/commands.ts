import type { OpenWikiCommand, OpenWikiOutputMode } from "../types.js";

/** A parsed invocation, or a message the CLI should print instead. */
export type ParsedCommand =
  | { kind: "run"; run: RunInvocation }
  | { kind: "visualize"; visualize: VisualizeInvocation }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

/** A documentation or chat run. */
export type RunInvocation = {
  command: OpenWikiCommand;
  outputMode: OpenWikiOutputMode;
  language?: string;
  modelId?: string;
  message?: string;
  print: boolean;
  debug: boolean;
  dryRun: boolean;
};

/** A visualizer invocation. */
export type VisualizeInvocation = {
  wikiPath?: string;
  port: number;
  open: boolean;
  exportDir?: string;
};

const DEFAULT_PORT = 4321;

/** Parses argv (without node and script) into one invocation. */
export function parseCommand(argv: string[]): ParsedCommand {
  if (argv.includes("--help") || argv.includes("-h")) return { kind: "help" };
  if (argv.includes("--version") || argv.includes("-v")) {
    return { kind: "version" };
  }

  if (argv[0] === "visualize") return parseVisualize(argv.slice(1));

  return parseRun(argv);
}

function parseVisualize(argv: string[]): ParsedCommand {
  const invocation: VisualizeInvocation = { port: DEFAULT_PORT, open: true };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;

    if (arg === "--no-open") {
      invocation.open = false;
      continue;
    }

    const port = readValue(arg, "--port", argv, index);
    if (port.matched) {
      if (port.value === undefined) {
        return { kind: "error", message: "--port requires a value." };
      }
      const parsed = Number(port.value);
      if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
        return {
          kind: "error",
          message: "--port must be between 1024 and 65535.",
        };
      }
      invocation.port = parsed;
      index += port.consumed;
      continue;
    }

    const exportDir = readValue(arg, "--export", argv, index);
    if (exportDir.matched) {
      if (!exportDir.value) {
        return { kind: "error", message: "--export requires a directory." };
      }
      invocation.exportDir = exportDir.value;
      index += exportDir.consumed;
      continue;
    }

    if (arg.startsWith("-")) {
      return { kind: "error", message: `Unknown option for visualize: ${arg}` };
    }

    invocation.wikiPath = arg;
  }

  return { kind: "visualize", visualize: invocation };
}

function parseRun(argv: string[]): ParsedCommand {
  const invocation: RunInvocation = {
    command: "chat",
    outputMode: "repository",
    print: false,
    debug: false,
    dryRun: false,
  };

  const words: string[] = [];
  let sawCommand = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;

    if (index === 0 && (arg === "code" || arg === "personal")) {
      invocation.outputMode = arg === "code" ? "repository" : "local-wiki";
      continue;
    }

    if (arg === "--init" || arg === "--update") {
      if (sawCommand) {
        return {
          kind: "error",
          message: "--init and --update cannot be used together.",
        };
      }
      invocation.command = arg === "--init" ? "init" : "update";
      sawCommand = true;
      continue;
    }

    if (arg === "--print" || arg === "-p") {
      invocation.print = true;
      continue;
    }

    if (arg === "--debug") {
      invocation.debug = true;
      continue;
    }

    if (arg === "--dry-run") {
      invocation.dryRun = true;
      continue;
    }

    const mode = readValue(arg, "--mode", argv, index);
    if (mode.matched) {
      if (mode.value !== "code" && mode.value !== "personal") {
        return { kind: "error", message: "--mode requires personal or code." };
      }
      invocation.outputMode =
        mode.value === "code" ? "repository" : "local-wiki";
      index += mode.consumed;
      continue;
    }

    const language = readValue(arg, "--language", argv, index, "-l");
    if (language.matched) {
      if (!language.value) {
        return { kind: "error", message: "--language requires a locale." };
      }
      invocation.language = language.value;
      index += language.consumed;
      continue;
    }

    const model = readValue(arg, "--model", argv, index, "--modelId");
    if (model.matched) {
      if (!model.value) {
        return { kind: "error", message: "--model requires a model id." };
      }
      invocation.modelId = model.value;
      index += model.consumed;
      continue;
    }

    if (arg.startsWith("-")) {
      return { kind: "error", message: `Unknown option: ${arg}` };
    }

    words.push(arg);
  }

  const message = words.join(" ").trim();
  if (message) invocation.message = message;

  return { kind: "run", run: invocation };
}

/**
 * Reads `--flag value` or `--flag=value`.
 *
 * `consumed` is how many extra argv entries the caller should skip, so the
 * separated form does not fall through and be read as a message word.
 */
function readValue(
  arg: string,
  flag: string,
  argv: string[],
  index: number,
  alias?: string,
): { matched: boolean; value?: string; consumed: number } {
  for (const name of alias ? [flag, alias] : [flag]) {
    if (arg === name) {
      return { matched: true, value: argv[index + 1], consumed: 1 };
    }

    if (arg.startsWith(`${name}=`)) {
      return { matched: true, value: arg.slice(name.length + 1), consumed: 0 };
    }
  }

  return { matched: false, consumed: 0 };
}

/** The `--help` body. */
export function getHelpText(): string {
  return `cl-openwiki
  A self-maintaining wiki for your codebase, written by Claude Code.

Usage
  cl-openwiki [code|personal] [--init|--update] [message]
  cl-openwiki --mode <personal|code> [--init|--update] [message]
  cl-openwiki [--language <locale>] [--init|--update] [message]
  cl-openwiki visualize [path] [--port <port>] [--no-open] [--export <dir>]

Commands
  code                  Run for the current repository, writing docs under openwiki/.
  personal              Run over the local personal wiki in ~/.cl-openwiki/wiki.
  visualize [path]      Serve a live graph and reader, or export a static graph.

Options
  --init                Generate initial documentation.
  --update              Update existing documentation.
  --mode <mode>         Choose the code brain (repository) or the personal brain.
  -l, --language <loc>  Generate documentation in the requested language or locale.
  -p, --print           Run once and print the final assistant output.
  --model <id>          Model alias or id for this run (default: opus).
  --debug               Stream Claude Code diagnostics.
  --dry-run             Show what would run without invoking the agent.
  --port <port>         For visualize: port to serve on (default 4321).
  --no-open             For visualize: do not open the browser automatically.
  --export <dir>        For visualize: write a static visualizer directory.
  -h, --help            Show this help.
  -v, --version         Show the version.

Authentication
  cl-openwiki drives the Claude Code CLI, so it uses whatever that CLI is
  already signed in with. Run "claude" once and sign in with your Claude
  subscription or an API key. An ANTHROPIC_API_KEY in the environment is
  removed from the run so a subscription is not silently bypassed; set
  CL_OPENWIKI_ALLOW_API_KEY=true to keep it.

Examples
  cl-openwiki --init
  cl-openwiki --update
  cl-openwiki personal --init
  cl-openwiki -p "Summarize the architecture pages"
  cl-openwiki visualize openwiki --export docs/wiki-graph`;
}
