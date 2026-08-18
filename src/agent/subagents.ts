import type { AgentDefinition } from "@anthropic-ai/claude-agent-sdk";
import type { OpenWikiCommand, OpenWikiOutputMode } from "../types.js";
import { adaptPrompt } from "./adapt.js";
import { resolveSkeletonCriticSubagents } from "./skeleton_critic.js";
import type { WikiSubAgent } from "./subagent-types.js";
import { resolveWikiQaSubagents } from "./wiki_qa_subagents.js";

/**
 * Tools every wiki reviewer is allowed. All three sub-agents are read-only by
 * contract, so none of them receives Write, Edit, or Task.
 */
const READ_ONLY_TOOLS = ["Read", "Glob", "Grep", "Bash", "WebFetch"];

/**
 * Builds the Claude Code agent definitions for one run.
 *
 * The verification sub-agents are init-only and repository-only, exactly as in
 * OpenWiki: `resolveSkeletonCriticSubagents` and `resolveWikiQaSubagents` own
 * that gate, so the rule stays in the vendored code and cannot drift here.
 */
export function createSubagents(
  command: OpenWikiCommand,
  outputMode: OpenWikiOutputMode,
): Record<string, AgentDefinition> {
  const subagents = [
    ...resolveSkeletonCriticSubagents(command, outputMode),
    ...resolveWikiQaSubagents(command, outputMode),
  ];

  return Object.fromEntries(
    subagents.map((subagent) => [
      subagent.name,
      toAgentDefinition(subagent, outputMode),
    ]),
  );
}

/** Converts one vendored definition into a Claude Code agent. */
function toAgentDefinition(
  subagent: WikiSubAgent,
  outputMode: OpenWikiOutputMode,
): AgentDefinition {
  return {
    description: adaptPrompt(subagent.description, outputMode),
    prompt: adaptPrompt(subagent.systemPrompt, outputMode),
    tools: READ_ONLY_TOOLS,
  };
}
