# cl-openwiki

A self-maintaining wiki for your codebase, written by Claude Code.

cl-openwiki is a port of [OpenWiki](https://github.com/langchain-ai/openwiki) that
replaces the DeepAgents model runtime with the Claude Code CLI. The agent loop and
model access belong to Claude Code, so a run uses whatever that CLI is already
signed in with — including a Claude subscription. Everything around the loop is
OpenWiki's: its prompts, its verification sub-agents, its write boundary, and its
deterministic OKF, Mermaid, and link passes.

|               | OpenWiki                               | cl-openwiki                           |
| ------------- | -------------------------------------- | ------------------------------------- |
| Agent runtime | DeepAgents + LangChain                 | Claude Code (Agent SDK)               |
| Model access  | 12 provider integrations, own API keys | Claude Code's own sign-in             |
| Prompts       | `src/agent/prompts/`                   | the same files, vendored              |
| Sub-agents    | skeleton critic, wiki QA               | the same three, as Claude Code agents |
| Output        | OKF v0.2 under `openwiki/`             | identical                             |
| Visualizer    | `openwiki visualize`                   | `cl-openwiki visualize`               |

## Install

```sh
brew install earchibald/tap/cl-openwiki
```

Or from npm:

```sh
npm install -g cl-openwiki
```

Sign in to Claude Code once, if you have not already:

```sh
claude
```

## Use

```sh
cl-openwiki --init        # generate the wiki for this repository
cl-openwiki --update      # refresh it after changes
cl-openwiki visualize     # explore it as a node graph
```

Run `cl-openwiki --help` for the full surface.

## Authentication

cl-openwiki spawns the Claude Code CLI, which carries its own authentication. To
keep a subscription from being silently bypassed, the run removes
`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`,
`CLAUDE_CODE_USE_BEDROCK`, and `CLAUDE_CODE_USE_VERTEX` from the spawned
process's environment. Set `CL_OPENWIKI_ALLOW_API_KEY=true` to keep whatever the
shell provides instead.

## Chat

`cl-openwiki` with no command opens an interactive chat about the wiki. That
chat is the Claude Code CLI itself, started with cl-openwiki's prompts,
sub-agents, skills, and write boundary, so it has that program's editor,
history, resume, and slash commands. `init` and `update` are batch runs and
drive the Agent SDK instead.

The write boundary holds in both. In a chat it is registered as a PreToolUse
hook that re-enters this package, so a refusal is enforced rather than
requested. Set `CL_OPENWIKI_CLAUDE_PATH` if `claude` is not on your PATH.

## What a run does

1. Migrates the existing wiki to valid OKF front matter.
2. Snapshots the wiki so provenance is stamped only on pages that really change.
3. Runs Claude Code with OpenWiki's system and user prompt for the command and mode.
4. Bounds every tool call: paths stay inside the run root, repository runs write
   only under `openwiki/`, and `.openwikiignore` denies reads and writes.
5. Stamps `generated` provenance, degrades unparseable Mermaid fences, rebuilds
   the indexes, and marks broken internal links in place.
6. Records the run in `openwiki/.last-update.json`.

Steps 1, 2, 5, and 6 are code-owned, not model-owned, exactly as upstream.

## Isolation

A run passes `settingSources: []`, so it does not inherit your `CLAUDE.md`,
project settings, or personal agents. A documentation run is driven entirely by
the prompts cl-openwiki assembles, which keeps results reproducible across
machines. Bundled skills are delivered through a generated plugin under
`~/.openwiki/plugin`, so a run never writes into your project or your
`~/.claude` configuration.

## Differences from OpenWiki

Ported and behaviourally equivalent:

- `--init`, `--update`, chat, `--print`, `--language`, `--mode`, `--dry-run`
- OKF v0.2 front matter, index synchronization, Mermaid validation, link validation
- The update no-op skip, `.openwikiignore`, `openwiki/INSTRUCTIONS.md`
- The skeleton critic and the two wiki-QA sub-agents
- `visualize`, including `--export`

Not ported:

- **Connectors and ingestion** (Gmail, Slack, Notion, X, web search, Custom MCP)
  and the `auth`, `ingest`, `cron`, and `ngrok` commands. Personal mode still
  runs, over files already present in `~/.openwiki/wiki`; the run tells the
  agent the connector tools are absent so it does not try to call them.
- **The Ink terminal UI.** Chat is a plain readline loop instead: a bare
  `cl-openwiki` on a terminal starts one, and each turn continues the same
  Claude Code session. There is no panel layout, slash-command menu, or
  in-session model switcher.
- **Telemetry.** cl-openwiki sends nothing anywhere.
- **Provider selection.** Model choice is `--model <alias|id>`, resolved by
  Claude Code against the signed-in account.

## Keeping the port in sync

Files under `src/agent/prompts/`, `src/okf/`, `src/mermaid/`, `src/visualize/`,
`src/wiki/link-validator.ts`, `src/agent/openwiki-ignore.ts`,
`src/agent/skeleton_critic.ts`, and `src/agent/wiki_qa_subagents.ts` are vendored
from OpenWiki with only import rewrites. Re-syncing is a copy plus the import
fix. Every runtime difference lives in `src/agent/adapt.ts`, which rewrites
DeepAgents tool names and virtual filesystem paths into Claude Code's real ones.

## Releasing

A release publishes one artifact: `cl-openwiki-<version>.tar.gz`, holding the
compiled CLI, its bundled skills, and its production dependency tree. Installing
it needs no build step and no network access. Nothing else is built — no source
archives, no per-platform binaries. (GitHub attaches its own auto-generated
source archives to every release; the Homebrew formula never points at them.)

Build and check the artifact locally, without publishing:

```sh
npm run build
node scripts/build-release-artifact.mjs
```

The script installs production dependencies from the lockfile, drops the
declaration files and source maps that only a TypeScript consumer reads,
normalizes file metadata so a rebuild is stable, then unpacks the result and
runs it to prove it starts.

Publish by pushing a version tag:

```sh
npm version patch && git push --follow-tags
```

`.github/workflows/release.yml` refuses a tag that disagrees with
`package.json`, runs the tests, builds the artifact, signs a provenance
attestation, and creates the release.

The Homebrew formula is bumped from the other side.
[earchibald/homebrew-tap](https://github.com/earchibald/homebrew-tap) runs its
own `bump-formulae` workflow, which reads the latest release here, verifies the
attestation, and rewrites the formula's `url` and `sha256`. Keeping the bump
there lets it use that repository's own `GITHUB_TOKEN`, so no personal access
token needs standing write access to the tap. It runs daily; to bump right
after a release:

```sh
gh workflow run bump-formulae.yml -R earchibald/homebrew-tap
```

## License

MIT, matching OpenWiki.
