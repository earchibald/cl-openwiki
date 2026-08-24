/**
 * Tools the wiki agent may use.
 *
 * Deliberately narrow: everything the OpenWiki prompts ask for, and nothing
 * that would let a documentation run reach the network or the user's other
 * projects. Writes are bounded further by the PreToolUse guard.
 *
 * Shared by both entry points. An init or update run passes this to the Agent
 * SDK; an interactive chat passes the same list to the Claude Code CLI as
 * `--allowed-tools`, so the two surfaces cannot drift apart.
 */
export const ALLOWED_TOOLS = [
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

/** Default model alias. Resolved by Claude Code against the active account. */
export const DEFAULT_MODEL = "opus";
