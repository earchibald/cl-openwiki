import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isFileNotFoundError } from "../platform/fs-errors.js";
import {
  clOpenWikiHomeDir,
  instructionsPath,
  localWikiDir,
  OPEN_WIKI_DIR,
  REPOSITORY_INSTRUCTIONS_FILE,
} from "./constants.js";

/** Creates the cl-openwiki home directory with owner-only permissions. */
export async function ensureHome(): Promise<void> {
  await mkdir(clOpenWikiHomeDir, { recursive: true, mode: 0o700 });
  await mkdir(localWikiDir, { recursive: true, mode: 0o700 });
}

/** Path of the optional steering file for a repository wiki. */
export function getRepositoryInstructionsPath(repoRoot: string): string {
  return path.join(repoRoot, OPEN_WIKI_DIR, REPOSITORY_INSTRUCTIONS_FILE);
}

/** Reads the repository wiki goal, or undefined when none is written. */
export async function readRepositoryWikiInstructions(
  repoRoot: string,
): Promise<string | undefined> {
  return readTrimmed(getRepositoryInstructionsPath(repoRoot));
}

/** Reads the personal wiki goal, or undefined when none is written. */
export async function readPersonalWikiInstructions(): Promise<
  string | undefined
> {
  return readTrimmed(instructionsPath);
}

async function readTrimmed(filePath: string): Promise<string | undefined> {
  try {
    const content = (await readFile(filePath, "utf8")).trim();
    return content.length > 0 ? content : undefined;
  } catch (error) {
    if (isFileNotFoundError(error)) return undefined;
    throw error;
  }
}
