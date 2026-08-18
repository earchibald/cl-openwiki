/**
 * The sub-agent shape the vendored OpenWiki definitions are written against.
 *
 * OpenWiki types these as DeepAgents `SubAgent`. cl-openwiki restates the same
 * three fields so the definitions can be re-synced from upstream unchanged,
 * and converts them to Claude Code `AgentDefinition`s at run time.
 */
export interface WikiSubAgent {
  name: string;
  description: string;
  systemPrompt: string;
}
