import type { OpenWikiOutputMode } from "../types.js";

/**
 * Translates OpenWiki's prompts from the DeepAgents runtime to Claude Code's.
 *
 * The prompt bodies under `prompts/` are vendored from OpenWiki byte-for-byte
 * so they can be re-synced with a copy. They name DeepAgents tools and address
 * files through a virtual filesystem root, neither of which exists here.
 * Claude Code reads and writes real paths relative to the run's working
 * directory, so an unadapted `/openwiki/quickstart.md` would name a file at the
 * host filesystem root.
 *
 * One deterministic rewrite runs at assembly time. Keeping it here leaves the
 * vendored text clean and puts every runtime difference in one reviewable
 * place. Every rule is optional: a phrase that upstream has since reworded is
 * simply not found, and the rest of the rewrite still applies.
 */

/** DeepAgents tool name mapped to the Claude Code tool that replaces it. */
const TOOL_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["write_file", "Write"],
  ["edit_file", "Edit"],
  ["read_file", "Read"],
  ["write_todos", "TodoWrite"],
  ["execute", "Bash"],
  ["glob", "Glob"],
  ["grep", "Grep"],
  ["task", "Task"],
  // DeepAgents has a dedicated directory-listing tool. Claude Code covers the
  // same ground with Glob, so both names collapse onto it.
  ["ls", "Glob"],
];

/** Runtime wording replaced before the tool table, so longer phrases win. */
const RUNTIME_PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bshell execute\b/giu, "Bash"],
  [/\bexecute tool\b/giu, "Bash tool"],
  [
    /\bFilesystem tools use a virtual root\b/giu,
    "Paths are real filesystem paths",
  ],
  [
    /\bFilesystem \/ is the repository root\.?/giu,
    "The working directory is the repository root.",
  ],
  [
    /\bFilesystem \/ is the (?:local )?wiki root\.?/giu,
    "The working directory is the wiki root.",
  ],
  [/\bfilesystem tools are rooted at\b/giu, "The working directory is"],
  [/\s*\(the current virtual filesystem root \/\)/giu, ""],
  [/,? which the filesystem tools expose as the virtual root \//giu, ""],
  [/\bthe virtual (?:filesystem )?root \//giu, "the wiki root"],
  [/\/-rooted (?:virtual )?paths/giu, "relative paths"],
  [/\bvirtual paths\b/giu, "paths"],
  [/\bvirtual path\b/giu, "path"],
];

/**
 * References to the upstream `openwiki` binary, which is not what ships here.
 *
 * The vendored prompts document upstream's CLI by name, so an unadapted run
 * tells the user to type `openwiki --init` — a command that does not exist on
 * a cl-openwiki install. Only command position is rewritten: the `openwiki/`
 * directory, `.openwikiignore`, and the `openwiki_` front-matter prefix are
 * real on-disk names and must survive untouched.
 */
const CLI_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  // Backticked command invocations: `openwiki --init`, `openwiki personal`.
  [/`openwiki(?=[\s`-])/gu, "`cl-openwiki"],
  // Prose that names the CLI itself rather than the upstream project.
  [/\bOpenWiki CLI\b/gu, "cl-openwiki CLI"],
];

/**
 * Statements about DeepAgents path handling that are wrong under Claude Code.
 *
 * Each is replaced with the equivalent rule for real paths. Matching is on the
 * distinctive fragment rather than the whole sentence so small upstream edits
 * elsewhere in the line do not silently drop the rewrite.
 */
const PATH_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /Never (?:type|pass) ~, ~\/\.openwiki\/wiki, or host paths (?:like|such as) \/Users\/\.\.\.[^.]*\./giu,
    "Keep every path inside the working directory shown below.",
  ],
  [
    /Never pass host absolute paths like \/Users\/\.\.\. to filesystem tools;[^.]*\./giu,
    "Prefer paths relative to the working directory shown below.",
  ],
  [
    /Those host paths are only valid with shell execute, and only when a source-specific instruction requires it\./giu,
    "",
  ],
  [
    /Do not pass host absolute paths to filesystem tools\. A host absolute path will be treated as a virtual path and will write to the wrong location\./giu,
    "Prefer paths relative to the working directory.",
  ],
];

/**
 * Rewrites a vendored OpenWiki prompt for the Claude Code runtime.
 *
 * `outputMode` decides how the virtual root is unwound: a repository run keeps
 * the `openwiki/` prefix because the working directory is the repository root,
 * while a personal run drops the leading slash entirely because the working
 * directory is the wiki itself.
 */
export function adaptPrompt(
  text: string,
  outputMode: OpenWikiOutputMode,
): string {
  let adapted = text;

  for (const [pattern, replacement] of PATH_RULES) {
    adapted = adapted.replace(pattern, replacement);
  }

  for (const [pattern, replacement] of RUNTIME_PHRASES) {
    adapted = adapted.replace(pattern, replacement);
  }

  adapted = adaptPaths(adapted, outputMode);
  adapted = adaptToolNames(adapted);
  adapted = adaptCliNames(adapted);

  return tidy(adapted);
}

/** Rewrites DeepAgents tool references into Claude Code tool references. */
export function adaptToolNames(text: string): string {
  let adapted = text;

  for (const [from, to] of TOOL_NAMES) {
    adapted = adapted.replace(new RegExp(`\\b${from}\\b`, "gu"), to);
  }

  return adapted;
}

/** Rewrites upstream `openwiki` command references to the shipped binary. */
export function adaptCliNames(text: string): string {
  let adapted = text;

  for (const [pattern, replacement] of CLI_NAMES) {
    adapted = adapted.replace(pattern, replacement);
  }

  return adapted;
}

/**
 * Unwinds virtual root-anchored paths into paths the real filesystem accepts.
 *
 * A leading slash is stripped only in front of something that reads as a wiki
 * path — a Markdown file, a known wiki directory, or the run metadata file —
 * so URLs, regexes, and ordinary prose are untouched.
 */
function adaptPaths(text: string, outputMode: OpenWikiOutputMode): string {
  let adapted = text
    .replaceAll("~/.openwiki/wiki", "the wiki root")
    .replaceAll("~/.openwiki", "the cl-openwiki home directory");

  // A root-anchored file path becomes relative in both modes: the working
  // directory is the repository root or the wiki root, and in neither case is
  // the host filesystem root the right target.
  adapted = adapted.replace(
    /(^|[^\w/.:-])\/((?:[A-Za-z_][\w.-]*\/)*[A-Za-z_][\w.-]*\.(?:md|json))\b/gu,
    "$1$2",
  );

  // A bare `/openwiki` keeps its directory name; only the slash goes.
  adapted = adapted.replace(/(^|[^\w/.-])\/openwiki\b/gu, "$1openwiki");

  if (outputMode === "repository") return adapted;

  return adapted.replace(
    /(^|[^\w/.:-])\/(sources|topics|people|projects)\//gu,
    "$1$2/",
  );
}

/** Removes artifacts the substitutions leave behind. */
function tidy(text: string): string {
  return (
    text
      // `ls, glob` both map to Glob; collapse the duplicate in tool lists.
      .replace(/\bGlob, Glob\b/gu, "Glob")
      .replace(/\bGlob and Glob\b/gu, "Glob")
      .replace(/[ \t]{2,}/gu, " ")
      .replace(/[ \t]+$/gmu, "")
  );
}
