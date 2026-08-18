import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import nodePath from "node:path";
import path from "node:path/posix";
import type {
  FileInfo,
  LsResult,
  MutationResult,
  ReadResult,
  WikiBackend,
} from "./types.js";

/**
 * A {@link WikiBackend} over the real filesystem, rooted at one directory.
 *
 * Virtual POSIX paths are resolved under `root`, and any path that escapes the
 * root is refused. This is the read boundary the wiki passes run inside; the
 * agent's own writes are bounded separately by the tool-permission guard.
 */
export class LocalWikiBackend implements WikiBackend {
  constructor(private readonly root: string) {}

  async ls(directoryPath: string): Promise<LsResult> {
    const resolved = this.resolve(directoryPath);
    if (resolved.error) return { error: resolved.error };

    let entries;
    try {
      entries = await readdir(resolved.hostPath, { withFileTypes: true });
    } catch (error) {
      return { error: describe(error) };
    }

    const files: FileInfo[] = entries.map((entry) => ({
      path: path.join(normalize(directoryPath), entry.name),
      is_dir: entry.isDirectory(),
    }));

    return { files };
  }

  async readRaw(filePath: string): Promise<ReadResult> {
    const resolved = this.resolve(filePath);
    if (resolved.error) return { error: resolved.error };

    try {
      const content = await readFile(resolved.hostPath, "utf8");
      return { data: { content } };
    } catch (error) {
      return { error: describe(error) };
    }
  }

  async write(filePath: string, content: string): Promise<MutationResult> {
    const resolved = this.resolve(filePath);
    if (resolved.error) return { error: resolved.error };

    try {
      await mkdir(nodePath.dirname(resolved.hostPath), { recursive: true });
      await writeFile(resolved.hostPath, content, "utf8");
      return {};
    } catch (error) {
      return { error: describe(error) };
    }
  }

  /**
   * Replaces `oldContent` with `newContent`.
   *
   * Every caller in the wiki passes the file's entire current body, so the
   * whole-file case is checked first and a stale read is reported rather than
   * silently overwritten. A substring edit is still honored for robustness.
   */
  async edit(
    filePath: string,
    oldContent: string,
    newContent: string,
  ): Promise<MutationResult> {
    const read = await this.readRaw(filePath);
    if (read.error) return { error: read.error };

    const current = toText(read.data?.content);
    if (current === null) return { error: `${filePath} is not a text file.` };

    if (current === oldContent) return this.write(filePath, newContent);

    const index = current.indexOf(oldContent);
    if (index === -1) {
      return { error: `${filePath} no longer contains the expected content.` };
    }

    const replaced =
      current.slice(0, index) +
      newContent +
      current.slice(index + oldContent.length);

    return this.write(filePath, replaced);
  }

  /** Maps a virtual POSIX path onto a host path inside the root. */
  private resolve(virtualPath: string): { hostPath: string; error?: string } {
    const relative = normalize(virtualPath).replace(/^\/+/u, "");
    const hostPath = nodePath.resolve(this.root, relative);
    const boundary = nodePath.resolve(this.root);

    if (
      hostPath !== boundary &&
      !hostPath.startsWith(boundary + nodePath.sep)
    ) {
      return {
        hostPath,
        error: `${virtualPath} resolves outside the wiki root.`,
      };
    }

    return { hostPath };
  }
}

/** Collapses a virtual path to an absolute POSIX path. */
function normalize(virtualPath: string): string {
  return path.resolve("/", virtualPath.replaceAll("\\", "/"));
}

/** Converts supported backend content into text. */
function toText(content: string | string[] | Uint8Array | undefined) {
  if (Array.isArray(content)) return content.join("\n");
  if (typeof content === "string") return content;
  return null;
}

/** Renders a filesystem failure as a short message. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
