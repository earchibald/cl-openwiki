# cl-openwiki — agent notes

cl-openwiki is a port of OpenWiki that runs on Claude Code instead of DeepAgents.

## Layout

| Path | Origin | Change policy |
|---|---|---|
| `src/agent/prompts/`, `src/agent/skeleton_critic.ts`, `src/agent/wiki_qa_subagents.ts`, `src/agent/openwiki-ignore.ts`, `src/agent/utils.ts` | vendored from OpenWiki | re-sync by copying, then fix imports; do not hand-edit |
| `src/okf/`, `src/mermaid/`, `src/wiki/link-validator.ts`, `src/visualize/` | vendored from OpenWiki | same |
| `src/agent/adapt.ts` | cl-openwiki | the single place runtime differences live |
| `src/agent/run.ts`, `guard.ts`, `finalize.ts`, `environment.ts`, `subagents.ts`, `capabilities.ts` | cl-openwiki | the Claude Code integration |
| `src/backend/` | cl-openwiki | restates the four filesystem operations the vendored passes need |

## Invariants

- The write boundary is a PreToolUse hook, never `canUseTool`. Naming a tool in
  `allowedTools` auto-approves it before `canUseTool` runs, so the callback
  cannot enforce anything. Do not move the guard back.
- Runs pass `settingSources: []`. A documentation run must not inherit the
  user's `CLAUDE.md`, project settings, or personal agents.
- `ANTHROPIC_API_KEY` and friends are stripped from the spawned environment so a
  subscription is not silently bypassed. `CL_OPENWIKI_ALLOW_API_KEY=true` opts out.
- Provenance, index synchronization, Mermaid degradation, and link stamping are
  code-owned, not model-owned. Keep them in `finalize.ts`.
- Chat turns skip the wiki-wide passes. Only init and update own a rebuild.

## Commands

```sh
npm run build      # tsc, both configs
npm test           # typecheck + vitest
npm run dev -- --help
```
