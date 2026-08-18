import type { OpenWikiOutputMode } from "../types.js";

/**
 * Names of OpenWiki's connector tools, which this build does not provide.
 *
 * OpenWiki's personal-wiki prompts are written against a connector runtime
 * (Gmail, Slack, Notion, X, web search, and an MCP bridge). cl-openwiki ports
 * the wiki generation, not the connector stack, and the prompts are vendored
 * unchanged so they stay easy to re-sync. Rather than cut those paragraphs out
 * and risk mangling the surrounding contract, the run states plainly that the
 * tools are absent, so the agent works from what is already on disk instead of
 * calling a tool that does not exist.
 */
const CONNECTOR_TOOL_PREFIX = "openwiki_";

/**
 * Returns the capability notice appended to a run's system prompt, or an empty
 * string when the mode needs none.
 */
export function createCapabilityNotice(outputMode: OpenWikiOutputMode): string {
  if (outputMode !== "local-wiki") return "";

  return `
Available tools in this build:
- This build has no connector runtime. No \`${CONNECTOR_TOOL_PREFIX}\`-prefixed tool exists, so ingestion, MCP bridging, and credentialed external fetching are unavailable. Ignore every instruction above that tells you to call one.
- Work from the wiki pages and any raw source files already present under the working directory. Where a page depends on evidence that only a connector could fetch, say so on the page instead of inventing the content.
`.trim();
}
