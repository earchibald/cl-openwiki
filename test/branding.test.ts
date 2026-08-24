import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { glob } from "node:fs/promises";
import { describe, expect, it } from "vitest";

/**
 * Files that produce text a user reads directly: CLI output and the
 * visualizer's page chrome. Vendored prompt bodies are excluded — they are
 * model-facing, and `adaptCliNames` rewrites their command references.
 */
const CHROME_GLOBS = ["src/cli/*.ts", "src/visualize/*.ts"];

/** Drops comments so a note about upstream does not read as a leak. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/(^|[^:])\/\/.*$/gmu, "$1");
}

describe("user-facing naming", () => {
  it("never shows the upstream product name in CLI or visualizer chrome", async () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const offenders: string[] = [];

    for (const pattern of CHROME_GLOBS) {
      for await (const file of glob(pattern, { cwd: root })) {
        const source = stripComments(await readFile(`${root}${file}`, "utf8"));
        source.split("\n").forEach((line, index) => {
          // `OpenWikiCommand` and friends are identifiers, not shown text.
          if (/(?<![A-Za-z0-9_])OpenWiki(?![A-Za-z0-9_])/u.test(line)) {
            offenders.push(`${file}:${index + 1}: ${line.trim()}`);
          }
        });
      }
    }

    expect(offenders).toEqual([]);
  });
});
