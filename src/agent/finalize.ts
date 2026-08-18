import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { LocalWikiBackend } from "../backend/local.js";
import { OPEN_WIKI_DIR } from "../config/constants.js";
import { validateWikiMermaid } from "../mermaid/wiki.js";
import { conceptBodiesEqual, setGeneratedEvent } from "../okf/frontmatter.js";
import {
  resolveConceptTypeLabel,
  resolveIndexLabels,
} from "../okf/index-labels.js";
import { migrateWikiToOkf, synchronizeWikiIndexes } from "../okf/index-sync.js";
import type { OpenWikiOutputMode } from "../types.js";
import { CL_OPENWIKI_PRODUCER_ACTOR } from "../version.js";
import { validateWikiInternalLinks } from "../wiki/link-validator.js";

/** Reserved wiki files that carry no concept front matter. */
const RESERVED_FILES = new Set(["index.md", "log.md"]);

/** Bodies of every concept page, keyed by wiki-relative path. */
export type WikiSnapshot = Map<string, string>;

/** Inputs shared by the passes that run around an agent run. */
export type FinalizeOptions = {
  runtimeRoot: string;
  outputMode: OpenWikiOutputMode;
  language?: string;
  /** The run's single stamp time, so every page written shares one `generated.at`. */
  now?: string;
};

/**
 * Migrates the existing wiki to valid OKF front matter before the agent runs.
 *
 * This is the `beforeAgent` half of OpenWiki's index middleware. It is owned by
 * cl-openwiki rather than the model, so a wiki written by an older producer is
 * brought forward deterministically.
 */
export async function prepareWiki(options: FinalizeOptions): Promise<void> {
  const backend = new LocalWikiBackend(options.runtimeRoot);
  await migrateWikiToOkf(
    backend,
    options.outputMode,
    resolveConceptTypeLabel(options.language),
  );
}

/**
 * Runs every deterministic pass that follows an agent run.
 *
 * Order matches OpenWiki: stamp provenance on pages whose body meaningfully
 * changed, degrade unparseable Mermaid fences, rebuild the indexes, then stamp
 * broken internal links in place. Link stamping never fails the run, so a later
 * update can repair from the inline comments.
 */
export async function finalizeWiki(
  options: FinalizeOptions,
  before: WikiSnapshot,
): Promise<void> {
  const backend = new LocalWikiBackend(options.runtimeRoot);
  const conceptType = resolveConceptTypeLabel(options.language);

  await stampGeneratedProvenance(options, before);
  await validateWikiMermaid(backend, options.outputMode);
  await synchronizeWikiIndexes(
    backend,
    options.outputMode,
    resolveIndexLabels(options.language),
    conceptType,
  );
  await validateWikiInternalLinks(backend, options.outputMode);
}

/**
 * Records the bodies of every concept page, for the provenance comparison.
 *
 * Taken before the agent runs. A page absent here is new, and a page whose body
 * is unchanged afterwards is not restamped, so a formatting-only edit does not
 * bump the recorded change time.
 */
export async function snapshotWiki(
  options: FinalizeOptions,
): Promise<WikiSnapshot> {
  const root = getWikiRoot(options);
  const snapshot: WikiSnapshot = new Map();

  for (const relative of await listConceptFiles(root)) {
    try {
      snapshot.set(relative, await readFile(path.join(root, relative), "utf8"));
    } catch {
      // A file that disappears between listing and reading is treated as new.
    }
  }

  return snapshot;
}

/**
 * Stamps the code-owned `generated` provenance event on changed concept pages.
 *
 * OpenWiki stamps this per write through middleware. Without a middleware seam,
 * the same rule is applied once against the pre-run snapshot, which yields the
 * same result and keeps one `generated.at` for the whole run.
 */
async function stampGeneratedProvenance(
  options: FinalizeOptions,
  before: WikiSnapshot,
): Promise<void> {
  const root = getWikiRoot(options);
  const backend = new LocalWikiBackend(root);
  const at = options.now ?? new Date().toISOString();

  for (const relative of await listConceptFiles(root)) {
    const previous = before.get(relative);
    const read = await backend.readRaw(`/${relative}`);
    if (read.error || typeof read.data?.content !== "string") continue;

    const current = read.data.content;
    if (previous !== undefined && conceptBodiesEqual(previous, current)) {
      continue;
    }

    const stamped = setGeneratedEvent(current, CL_OPENWIKI_PRODUCER_ACTOR, at);
    if (stamped === current) continue;

    await backend.edit(`/${relative}`, current, stamped);
  }
}

/** The directory holding the wiki pages themselves. */
function getWikiRoot(options: FinalizeOptions): string {
  return options.outputMode === "repository"
    ? path.join(options.runtimeRoot, OPEN_WIKI_DIR)
    : options.runtimeRoot;
}

/** Lists non-reserved Markdown pages under a wiki root, recursively. */
async function listConceptFiles(root: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(directory: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        await walk(path.join(directory, entry.name), relative);
        continue;
      }

      if (
        entry.isFile() &&
        entry.name.toLowerCase().endsWith(".md") &&
        !RESERVED_FILES.has(entry.name)
      ) {
        files.push(relative);
      }
    }
  }

  await walk(root, "");
  return files.sort();
}
