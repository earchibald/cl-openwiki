#!/usr/bin/env node
/**
 * Builds the one artifact a release needs: a self-contained runtime tarball.
 *
 * The tarball carries the compiled CLI, its bundled skills, and its production
 * dependency tree — nothing else. An installer untars it and runs it. No build
 * step, no network fetch, no dev dependencies.
 *
 * The build is deterministic: the same commit and the same lockfile produce a
 * byte-identical tarball on the same platform. That comes from three things —
 * an exact `npm ci` from the lockfile, normalized file metadata (fixed mtime,
 * fixed mode, uid/gid 0), and a sorted member list fed to tar.
 *
 * Determinism is not the integrity mechanism, because GNU tar and bsdtar can
 * still disagree on details this script does not control. What a consumer
 * verifies is the sha256 of the published asset, plus the provenance
 * attestation the release workflow signs over that exact file.
 *
 * Usage:
 *   node scripts/build-release-artifact.mjs [--out-dir <dir>] [--keep-staging]
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  createReadStream,
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * Fixed timestamp stamped on every archived file. Any constant works; this is
 * the customary "reproducible builds" epoch, and it keeps tar's output stable
 * no matter when or where the build runs.
 */
const SOURCE_DATE_EPOCH = 0;

/**
 * Paths copied from the repository into the artifact, relative to the root.
 * Everything the CLI opens at runtime is here and nothing else is: `src/`,
 * `test/`, and the tooling configs stay behind.
 */
const REPO_CONTENTS = ["dist", "skills", "README.md", "LICENSE"];

/**
 * package.json fields the runtime artifact has no use for. `devDependencies`
 * is the important one — leaving it in invites an installer to fetch it.
 */
const DROPPED_MANIFEST_FIELDS = [
  "devDependencies",
  "scripts",
  "prettier",
  "vitest",
];

/**
 * Compiled output that only a TypeScript consumer reads. The artifact is run,
 * never imported as a typed library, so declarations and maps are dead weight.
 */
const isBuildTimeOnly = (file) =>
  file.endsWith(".d.ts") ||
  file.endsWith(".d.mts") ||
  file.endsWith(".map") ||
  file.endsWith(".tsbuildinfo");

/**
 * Parse the flags this script accepts.
 */
function parseArgs(argv) {
  const args = { outDir: path.join(ROOT, "release"), keepStaging: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out-dir") args.outDir = path.resolve(argv[++i]);
    else if (argv[i] === "--keep-staging") args.keepStaging = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

/**
 * Run a command in a directory, letting its output through to the terminal.
 */
function run(command, commandArgs, cwd) {
  execFileSync(command, commandArgs, { cwd, stdio: "inherit" });
}

/**
 * Every file under a directory, as paths relative to it, sorted so the archive
 * member order does not depend on the filesystem's readdir order.
 */
function walk(dir, prefix = "") {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

/**
 * Strip the build-time-only files tsc emits beside the JavaScript.
 */
function pruneCompiledOutput(dir) {
  let removed = 0;
  for (const rel of walk(dir)) {
    if (!isBuildTimeOnly(rel)) continue;
    rmSync(path.join(dir, rel));
    removed++;
  }
  return removed;
}

/**
 * Remove empty directories left behind by pruning, deepest first, so the tree
 * does not carry directories the artifact has no files in.
 */
function pruneEmptyDirs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = path.join(dir, entry.name);
    pruneEmptyDirs(child);
    if (readdirSync(child).length === 0) rmSync(child, { recursive: true });
  }
}

/**
 * Write the artifact's package.json: the published manifest minus the fields
 * only a development checkout needs.
 */
function writeRuntimeManifest(stagingDir) {
  const manifest = JSON.parse(
    readFileSync(path.join(ROOT, "package.json"), "utf8"),
  );
  for (const field of DROPPED_MANIFEST_FIELDS) delete manifest[field];
  writeFileSync(
    path.join(stagingDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

/**
 * Install the production dependency tree from the lockfile.
 *
 * `--omit=dev` drops the toolchain, `--ignore-scripts` keeps a dependency from
 * running code during packaging, and the lockfile pins every resolved version.
 * The optional peer dependencies (jsdom, mermaid) stay out: the CLI degrades
 * without them, and they are the largest thing in the tree.
 */
function installProductionDeps(stagingDir) {
  cpSync(
    path.join(ROOT, "package-lock.json"),
    path.join(stagingDir, "package-lock.json"),
  );
  run(
    "npm",
    [
      "ci",
      "--omit=dev",
      "--omit=optional",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ],
    stagingDir,
  );
  // The lockfile is an input to packaging, not something the artifact runs on.
  rmSync(path.join(stagingDir, "package-lock.json"));

  const modules = path.join(stagingDir, "node_modules");
  // npm's own bookkeeping, and the symlink farm for dependency executables.
  // Nothing here spawns a dependency binary, and dropping the farm keeps the
  // archive free of symlinks.
  rmSync(path.join(modules, ".package-lock.json"), { force: true });
  rmSync(path.join(modules, ".bin"), { recursive: true, force: true });
  return modules;
}

/**
 * Give every file the same owner-independent metadata, so two builds on two
 * machines archive the same bytes. Modes collapse to 0644, except directories
 * and the CLI entry point, which must stay executable.
 */
function normalizeMetadata(stagingDir, executables) {
  const exact = new Set(executables);
  const stamp = (target) =>
    utimesSync(target, SOURCE_DATE_EPOCH, SOURCE_DATE_EPOCH);

  const visit = (dir, prefix = "") => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(abs, rel);
        chmodSync(abs, 0o755);
      } else {
        chmodSync(abs, exact.has(rel) ? 0o755 : 0o644);
      }
      stamp(abs);
    }
  };

  visit(stagingDir);
  chmodSync(stagingDir, 0o755);
  stamp(stagingDir);
}

/**
 * Whether the system tar is bsdtar. GNU tar and bsdtar spell the ownership
 * overrides differently, and macOS ships bsdtar while CI runners ship GNU.
 */
function isBsdTar() {
  const version = execFileSync("tar", ["--version"], { encoding: "utf8" });
  return /bsdtar/i.test(version);
}

/**
 * Archive the staging tree into a deterministic .tar.gz.
 *
 * Members are listed explicitly, in sorted order, with recursion off, so tar
 * never contributes its own ordering. gzip runs with -n so the compressed
 * stream carries no timestamp of its own.
 */
function writeTarball(stagingDir, prefix, outFile) {
  const parent = path.dirname(stagingDir);
  const members = [
    prefix,
    ...walk(stagingDir).map((rel) => `${prefix}/${rel}`),
  ];
  const ownership = isBsdTar()
    ? ["--uid", "0", "--gid", "0"]
    : ["--owner=0", "--group=0"];

  // The list goes to a real file rather than down a pipe: `tar -T` reopens the
  // path it is given, and a pipe's /dev/fd entry cannot be reopened on Linux.
  // It sits beside the staging tree, not inside it, so it is not archived.
  const listFile = path.join(parent, "members.txt");
  writeFileSync(listFile, `${members.join("\n")}\n`);

  // tar and gzip run as separate steps rather than a pipeline, so a failure in
  // either one surfaces as a non-zero exit instead of being masked by the exit
  // code of the last stage.
  const rawTar = path.join(parent, "artifact.tar");
  try {
    run(
      "tar",
      [
        "--format=ustar",
        ...ownership,
        "--numeric-owner",
        "--no-recursion",
        "-cf",
        rawTar,
        "-T",
        listFile,
      ],
      parent,
    );
    // -n keeps gzip from stamping its own timestamp into the stream.
    execFileSync("sh", ["-c", 'gzip -9nc "$1" > "$2"', "sh", rawTar, outFile], {
      cwd: parent,
      stdio: ["ignore", "inherit", "inherit"],
    });
  } finally {
    rmSync(listFile, { force: true });
    rmSync(rawTar, { force: true });
  }
}

/**
 * The sha256 of a file, lowercase hex, as Homebrew records it.
 */
async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Prove the packaged tree runs on its own: unpack it somewhere else and ask
 * the CLI for its version. A tarball that cannot start is not a release.
 */
function smokeTest(outDir, tarball, prefix, expectedVersion) {
  const sandbox = path.join(outDir, ".smoke");
  rmSync(sandbox, { recursive: true, force: true });
  mkdirSync(sandbox, { recursive: true });
  run("tar", ["-xzf", tarball, "-C", sandbox], outDir);

  const entry = path.join(sandbox, prefix, "dist", "cli", "cli.js");
  const reported = execFileSync(process.execPath, [entry, "--version"], {
    encoding: "utf8",
  }).trim();
  if (!reported.includes(expectedVersion)) {
    throw new Error(
      `packaged CLI reports "${reported}", expected version ${expectedVersion}`,
    );
  }
  rmSync(sandbox, { recursive: true, force: true });
  return reported;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const stagingRoot = path.join(args.outDir, ".staging");

  rmSync(args.outDir, { recursive: true, force: true });
  mkdirSync(stagingRoot, { recursive: true });

  const manifest = JSON.parse(
    readFileSync(path.join(ROOT, "package.json"), "utf8"),
  );
  const { name, version } = manifest;
  const prefix = `${name}-${version}`;
  const stagingDir = path.join(stagingRoot, prefix);
  mkdirSync(stagingDir);

  for (const entry of REPO_CONTENTS) {
    const source = path.join(ROOT, entry);
    if (!statSync(source, { throwIfNoEntry: false })) {
      throw new Error(
        `missing required content: ${entry} (run npm run build?)`,
      );
    }
    cpSync(source, path.join(stagingDir, entry), { recursive: true });
  }

  const pruned = pruneCompiledOutput(path.join(stagingDir, "dist"));
  pruneEmptyDirs(path.join(stagingDir, "dist"));
  writeRuntimeManifest(stagingDir);
  installProductionDeps(stagingDir);
  normalizeMetadata(stagingDir, ["dist/cli/cli.js"]);

  const tarball = path.join(args.outDir, `${prefix}.tar.gz`);
  writeTarball(stagingDir, prefix, tarball);

  const digest = await sha256(tarball);
  writeFileSync(`${tarball}.sha256`, `${digest}  ${prefix}.tar.gz\n`);

  const reported = smokeTest(args.outDir, tarball, prefix, version);
  if (!args.keepStaging) rmSync(stagingRoot, { recursive: true, force: true });

  const bytes = statSync(tarball).size;
  console.log("");
  console.log(`artifact  ${path.relative(ROOT, tarball)}`);
  console.log(`size      ${(bytes / 1024 / 1024).toFixed(2)} MiB`);
  console.log(`sha256    ${digest}`);
  console.log(`smoke     ${reported}`);
  console.log(`pruned    ${pruned} build-time-only files from dist/`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
