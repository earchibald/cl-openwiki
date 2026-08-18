import { describe, expect, it } from "vitest";
import { OpenWikiIgnore } from "../src/agent/openwiki-ignore.js";
import { decideToolCall } from "../src/agent/guard.js";

type Overrides = Partial<Parameters<typeof decideToolCall>[0]>;

function guard(overrides: Overrides = {}) {
  return (toolName: string, input: Record<string, unknown>) =>
    decideToolCall(
      {
        runtimeRoot: "/repo",
        outputMode: "repository",
        openWikiIgnore: new OpenWikiIgnore([]),
        ...overrides,
      },
      toolName,
      input,
    );
}

describe("createToolGuard", () => {
  it("allows a write inside the wiki", () => {
    const result = guard()("Write", { file_path: "openwiki/a.md" });
    expect(result.behavior).toBe("allow");
  });

  it("denies a repository write outside the wiki", () => {
    const result = guard()("Write", { file_path: "src/index.ts" });
    expect(result).toMatchObject({ behavior: "deny" });
  });

  it("allows a personal run to write its whole root", () => {
    const result = guard({ outputMode: "local-wiki" })("Write", {
      file_path: "quickstart.md",
    });
    expect(result.behavior).toBe("allow");
  });

  it("denies a path that escapes the run root", () => {
    const result = guard()("Read", { file_path: "../secrets.env" });
    expect(result).toMatchObject({ behavior: "deny" });
  });

  it("denies reads of ignored paths", () => {
    const result = guard({ openWikiIgnore: new OpenWikiIgnore(["private/"]) })(
      "Read",
      { file_path: "private/notes.md" },
    );
    expect(result).toMatchObject({ behavior: "deny" });
  });

  it("restricts the shell only while ignore rules are active", () => {
    const open = guard()("Bash", { command: "rg --files" });
    expect(open.behavior).toBe("allow");

    const restricted = guard({
      openWikiIgnore: new OpenWikiIgnore(["private/"]),
    });
    expect(restricted("Bash", { command: "cat private/x" })).toMatchObject({
      behavior: "deny",
    });
    expect(restricted("Bash", { command: "pwd" })).toMatchObject({
      behavior: "allow",
    });
  });

  it("passes tool input through untouched when allowing", () => {
    const result = guard()("Read", { file_path: "README.md" });
    expect(result).toEqual({ behavior: "allow" });
  });
});
