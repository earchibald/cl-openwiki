import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UNKNOWN_VERSION = "0.0.0-unknown";

/**
 * Reads cl-openwiki's own version from its `package.json` at module load, so
 * the runtime version can never drift from the published one. Walks up from
 * this module, which works from source, from `dist/`, and from an install.
 */
function readOwnVersion(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));

  for (;;) {
    try {
      const pkg = JSON.parse(
        readFileSync(path.join(dir, "package.json"), "utf8"),
      ) as { name?: string; version?: string };

      if (pkg.name === "cl-openwiki" && typeof pkg.version === "string") {
        return pkg.version;
      }
    } catch {
      // No readable manifest here; keep walking up.
    }

    const parent = path.dirname(dir);
    if (parent === dir) return UNKNOWN_VERSION;
    dir = parent;
  }
}

export const CL_OPENWIKI_VERSION = readOwnVersion();

/**
 * The OKF producer actor stamped on `generated` events (OKF v0.2 §7
 * `<producer>/<version>`). cl-openwiki declares itself rather than
 * impersonating OpenWiki, so a wiki records which producer wrote each page.
 */
export const CL_OPENWIKI_PRODUCER_ACTOR = `cl-openwiki/${CL_OPENWIKI_VERSION}`;
