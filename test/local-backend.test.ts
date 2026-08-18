import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { LocalWikiBackend } from "../src/backend/local.js";

let root: string;
let backend: LocalWikiBackend;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-"));
  backend = new LocalWikiBackend(root);
});

describe("LocalWikiBackend", () => {
  it("writes and reads through virtual paths", async () => {
    expect(await backend.write("/a/b.md", "body")).toEqual({});
    expect(await backend.readRaw("/a/b.md")).toEqual({
      data: { content: "body" },
    });
    expect(await readFile(path.join(root, "a/b.md"), "utf8")).toBe("body");
  });

  it("lists entries with is_dir", async () => {
    await backend.write("/dir/page.md", "x");
    const result = await backend.ls("/dir");
    expect(result.files).toEqual([{ path: "/dir/page.md", is_dir: false }]);
  });

  it("replaces whole-file content on edit", async () => {
    await backend.write("/p.md", "old");
    expect(await backend.edit("/p.md", "old", "new")).toEqual({});
    expect(await backend.readRaw("/p.md")).toEqual({
      data: { content: "new" },
    });
  });

  it("reports a stale edit instead of overwriting", async () => {
    await backend.write("/p.md", "current");
    const result = await backend.edit("/p.md", "stale", "new");
    expect(result.error).toMatch(/no longer contains/u);
    expect(await backend.readRaw("/p.md")).toEqual({
      data: { content: "current" },
    });
  });

  it("clamps a traversing path back into the root", async () => {
    const outside = path.join(root, "..", "cl-openwiki-outside.md");
    await writeFile(outside, "secret");

    // The path is virtual, so `..` above the root collapses to the root itself
    // rather than escaping it. The write lands inside, and the read of the file
    // that really is outside fails because it is not reachable.
    expect(await backend.write("/../landed.md", "x")).toEqual({});
    expect(await readFile(path.join(root, "landed.md"), "utf8")).toBe("x");
    expect(
      (await backend.readRaw("/../cl-openwiki-outside.md")).error,
    ).toBeTruthy();
    expect(await readFile(outside, "utf8")).toBe("secret");
  });

  it("reports a missing file as an error rather than throwing", async () => {
    expect((await backend.readRaw("/missing.md")).error).toBeTruthy();
    expect((await backend.ls("/missing")).error).toBeTruthy();
  });
});
