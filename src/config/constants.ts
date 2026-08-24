import os from "node:os";
import path from "node:path";

/** Directory a repository wiki is written to, relative to the repo root. */
export const OPEN_WIKI_DIR = "openwiki";

/** Repository run metadata, relative to the repo root. */
export const UPDATE_METADATA_PATH = `${OPEN_WIKI_DIR}/.last-update.json`;

/** Optional per-wiki steering file read as the run's wiki goal. */
export const REPOSITORY_INSTRUCTIONS_FILE = "INSTRUCTIONS.md";

/**
 * cl-openwiki's own state directory.
 *
 * Shared with upstream OpenWiki on purpose: the personal wiki, the run's
 * steering file, and the generated plugin all live here, so a wiki written by
 * either producer is the same wiki. Provenance still records which one wrote a
 * page, through `CL_OPENWIKI_PRODUCER_ACTOR`.
 */
export const clOpenWikiHomeDir = path.join(os.homedir(), ".openwiki");

/** Where the personal-mode wiki lives. */
export const localWikiDir = path.join(clOpenWikiHomeDir, "wiki");

/** Generated plugin directory that carries bundled skills into a run. */
export const pluginDir = path.join(clOpenWikiHomeDir, "plugin");

/** Free-text goal applied to personal-mode runs. */
export const instructionsPath = path.join(clOpenWikiHomeDir, "INSTRUCTIONS.md");
