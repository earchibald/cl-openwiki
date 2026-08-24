import path from "node:path";
import type {
  HookCallbackMatcher,
  HookJSONOutput,
  PreToolUseHookInput,
} from "@anthropic-ai/claude-agent-sdk";
import { OPEN_WIKI_DIR } from "../config/constants.js";
import type { OpenWikiOutputMode } from "../types.js";
import { OPENWIKI_IGNORE_FILE, OpenWikiIgnore } from "./openwiki-ignore.js";

/** Tools that mutate the filesystem, mapped to the input field naming the target. */
const WRITE_TOOL_PATHS: Record<string, string> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** Tools that read the filesystem, mapped to the input field naming the target. */
const READ_TOOL_PATHS: Record<string, string> = {
  Read: "file_path",
  Glob: "path",
  Grep: "path",
};

/**
 * Shell commands still allowed while `.openwikiignore` rules are active.
 *
 * This mirrors OpenWiki's allowlist and its reasoning: while rules are active
 * no static scan can prove what an arbitrary shell command reads, so shell is
 * denied except for the few anchored commands the workflow needs and that
 * cannot reach an excluded path.
 */
const ALLOWED_IGNORED_SHELL_COMMANDS = [
  /^pwd$/u,
  /^git\s+(?:--no-pager\s+)?rev-parse\s+HEAD$/u,
  /^rm\s+-f\s+(?:\.\/)?openwiki\/_plan\.md$/u,
];

/** Inputs that shape one run's tool boundary. */
export type GuardOptions = {
  /** Absolute path the run is rooted at. */
  runtimeRoot: string;
  /** Repository runs are docs-only; a personal wiki owns its whole root. */
  outputMode: OpenWikiOutputMode;
  /** Parsed `.openwikiignore` rules, inactive when the file is absent. */
  openWikiIgnore: OpenWikiIgnore;
};

/**
 * Builds the PreToolUse hook that bounds a run.
 *
 * Claude Code has no virtual filesystem, so the boundary OpenWiki gets from its
 * DeepAgents backend is enforced here instead: every path a tool touches must
 * resolve inside the runtime root, repository runs may only write under
 * `openwiki/`, and `.openwikiignore` denies both reads and writes.
 *
 * This is a hook rather than a `canUseTool` callback on purpose. Naming a tool
 * in `allowedTools` auto-approves it before `canUseTool` is consulted, which
 * would leave the boundary to the prompt alone. A PreToolUse hook runs on every
 * call regardless of the allowlist, so the refusal is enforced, not requested.
 */
export function createToolGuard(
  options: GuardOptions,
): Partial<Record<"PreToolUse", HookCallbackMatcher[]>> {
  const root = path.resolve(options.runtimeRoot);

  return {
    PreToolUse: [
      {
        hooks: [
          async (input): Promise<HookJSONOutput> => {
            const event = input as PreToolUseHookInput;
            const toolInput = (event.tool_input ?? {}) as Record<
              string,
              unknown
            >;

            return toHookOutput(
              check(event.tool_name, toolInput, root, options),
            );
          },
        ],
      },
    ],
  };
}

/** Applies the boundary to one tool call. */
function check(
  toolName: string,
  input: Record<string, unknown>,
  root: string,
  options: GuardOptions,
): PermissionResult {
  const writeField = WRITE_TOOL_PATHS[toolName];
  if (writeField) {
    return checkPath(String(input[writeField] ?? ""), root, options, true);
  }

  const readField = READ_TOOL_PATHS[toolName];
  if (readField && typeof input[readField] === "string") {
    return checkPath(input[readField], root, options, false);
  }

  if (toolName === "Bash") {
    return checkShell(String(input.command ?? ""), options);
  }

  return allow();
}

/** A boundary decision, before it is shaped for the hook protocol. */
export type PermissionResult =
  { behavior: "allow" } | { behavior: "deny"; message: string };

/** Renders a decision as a PreToolUse hook result. */
export function toHookOutput(result: PermissionResult): HookJSONOutput {
  if (result.behavior === "allow") {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
      },
    };
  }

  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: result.message,
    },
  };
}

/** Exposed for tests: the decision for one tool call. */
export function decideToolCall(
  options: GuardOptions,
  toolName: string,
  input: Record<string, unknown>,
): PermissionResult {
  return check(toolName, input, path.resolve(options.runtimeRoot), options);
}

/** Applies the root, docs-only, and ignore rules to one path. */
function checkPath(
  target: string,
  root: string,
  options: GuardOptions,
  isWrite: boolean,
): PermissionResult {
  if (!target) return allow();

  const absolute = path.resolve(root, target);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    return deny(
      `${target} is outside the run root ${root}. Keep every path inside it.`,
    );
  }

  const relative = path.relative(root, absolute).split(path.sep).join("/");

  if (options.openWikiIgnore.ignores(relative)) {
    return deny(`Path is excluded by ${OPENWIKI_IGNORE_FILE}: ${target}`);
  }

  if (isWrite && options.outputMode === "repository" && !isDocsPath(relative)) {
    return deny(
      `Repository init/update runs may only write under ${OPEN_WIKI_DIR}/. Refused path: ${target}`,
    );
  }

  return allow();
}

/**
 * Restricts shell to the allowlist while ignore rules are active.
 *
 * With no active rules the shell is unrestricted, matching OpenWiki: the
 * read boundary only exists when the repository asks for one.
 */
function checkShell(command: string, options: GuardOptions): PermissionResult {
  if (!options.openWikiIgnore.isActive) return allow();

  const normalized = command.trim();
  if (ALLOWED_IGNORED_SHELL_COMMANDS.some((rule) => rule.test(normalized))) {
    return allow();
  }

  return deny(
    `Shell is limited to a few maintenance commands while ${OPENWIKI_IGNORE_FILE} is active. Use Read, Glob, and Grep for discovery.`,
  );
}

/** Whether a repository-relative path lives in the generated wiki. */
function isDocsPath(relative: string): boolean {
  return relative === OPEN_WIKI_DIR || relative.startsWith(`${OPEN_WIKI_DIR}/`);
}

function allow(): PermissionResult {
  return { behavior: "allow" };
}

function deny(message: string): PermissionResult {
  return { behavior: "deny", message };
}
