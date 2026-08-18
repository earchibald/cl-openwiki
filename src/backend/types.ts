/**
 * Minimal filesystem contract shared by the vendored OKF, Mermaid, and
 * link-validation passes.
 *
 * OpenWiki upstream types these passes against DeepAgents' `BackendProtocolV2`.
 * cl-openwiki does not run DeepAgents, so it restates the four operations those
 * passes actually use. Keeping the shape identical lets the vendored modules be
 * re-synced from upstream with an import rewrite and nothing else.
 */

/** One directory entry, identified by its virtual path. */
export interface FileInfo {
  path: string;
  is_dir: boolean;
}

/** Result of listing a directory. */
export interface LsResult {
  files?: FileInfo[];
  error?: string;
}

/** Result of reading a file. */
export interface ReadResult {
  data?: { content?: string | string[] | Uint8Array };
  error?: string;
}

/** Result of a mutating operation. */
export interface MutationResult {
  error?: string;
}

/**
 * The filesystem surface the wiki passes operate against.
 *
 * Paths are POSIX virtual paths. `/` is the runtime root: the repository root
 * in code mode, or the local wiki directory in personal mode.
 */
export interface WikiBackend {
  ls(directoryPath: string): Promise<LsResult>;
  readRaw(filePath: string): Promise<ReadResult>;
  write(filePath: string, content: string): Promise<MutationResult>;
  edit(
    filePath: string,
    oldContent: string,
    newContent: string,
  ): Promise<MutationResult>;
}

/** Alias kept so vendored upstream modules compile without edits. */
export type BackendProtocolV2 = WikiBackend;
