import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runGuardHook } from "../src/agent/guard-hook.js";
import {
  createChatInvocation,
  guardHookEntry,
  shellQuote,
} from "../src/cli/chat.js";

/** Reads one flag's value out of a built argv. */
function flag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

describe("createChatInvocation", () => {
  it("hands the session to the Claude Code CLI", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-chat-"));
    const invocation = await createChatInvocation({
      outputMode: "repository",
      runtimeRoot: root,
      debug: false,
    });

    expect(invocation.command).toBe("claude");
    expect(invocation.cwd).toBe(root);
  });

  it("isolates the session from the user's own configuration", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-chat-"));
    const invocation = await createChatInvocation({
      outputMode: "repository",
      runtimeRoot: root,
      debug: false,
    });

    expect(flag(invocation.args, "--setting-sources")).toBe("");
    expect(invocation.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("registers the write boundary as a PreToolUse hook", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-chat-"));
    const invocation = await createChatInvocation({
      outputMode: "repository",
      runtimeRoot: root,
      debug: false,
    });

    const settings = JSON.parse(flag(invocation.args, "--settings") ?? "{}");
    const hook = settings.hooks.PreToolUse[0].hooks[0];

    expect(hook.type).toBe("command");
    expect(hook.command).toContain("__guard-hook");
    expect(hook.command).toContain("--mode repository");
  });

  it("carries the wiki prompt and the narrow tool list", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-chat-"));
    const invocation = await createChatInvocation({
      outputMode: "repository",
      runtimeRoot: root,
      debug: false,
    });

    expect(flag(invocation.args, "--system-prompt")).toContain("OpenWiki");
    expect(flag(invocation.args, "--allowed-tools")).toBe(
      "Read,Write,Edit,Glob,Grep,Bash,Task,TodoWrite,Skill",
    );
  });

  it("passes a command-line message as the opening prompt", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-chat-"));
    const invocation = await createChatInvocation({
      outputMode: "repository",
      runtimeRoot: root,
      debug: false,
      firstMessage: "what does the guard do?",
    });

    expect(invocation.args.at(-1)).toBe("what does the guard do?");
  });
});

describe("shellQuote", () => {
  it("leaves plain paths bare and quotes the rest", () => {
    expect(shellQuote("/usr/local/bin/node")).toBe("/usr/local/bin/node");
    expect(shellQuote("/Users/a b/cli.js")).toBe("'/Users/a b/cli.js'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});

describe("runGuardHook", () => {
  const args = (root: string) => ["--root", root, "--mode", "repository"];

  it("allows a write inside the wiki", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-hook-"));
    const decision = await runGuardHook(
      args(root),
      JSON.stringify({
        tool_name: "Write",
        tool_input: { file_path: "openwiki/quickstart.md" },
      }),
    );

    expect(decision.hookSpecificOutput).toMatchObject({
      permissionDecision: "allow",
    });
  });

  it("denies a write outside the wiki", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-hook-"));
    const decision = await runGuardHook(
      args(root),
      JSON.stringify({
        tool_name: "Write",
        tool_input: { file_path: "src/index.ts" },
      }),
    );

    expect(decision.hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
    });
  });

  it("denies a read escaping the run root", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-hook-"));
    const decision = await runGuardHook(
      args(root),
      JSON.stringify({
        tool_name: "Read",
        tool_input: { file_path: "../../etc/passwd" },
      }),
    );

    expect(decision.hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
    });
  });

  it("applies .openwikiignore rules from the run root", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-hook-"));
    await writeFile(path.join(root, ".openwikiignore"), "secrets/\n", "utf8");

    const decision = await runGuardHook(
      args(root),
      JSON.stringify({
        tool_name: "Read",
        tool_input: { file_path: "secrets/keys.txt" },
      }),
    );

    expect(decision.hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
    });
  });

  it("allows a payload it cannot read rather than failing the tool call", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "cl-openwiki-hook-"));
    const decision = await runGuardHook(args(root), "not json");

    expect(decision.hookSpecificOutput).toMatchObject({
      permissionDecision: "allow",
    });
  });
});

describe("guardHookEntry", () => {
  // A hook whose command cannot start is a non-blocking error in Claude Code:
  // the tool call proceeds. An unresolvable entry point therefore disables the
  // write boundary silently, so the path must exist.
  it("names an entry point that exists on disk", () => {
    const entry = guardHookEntry().at(-1);

    expect(entry).toMatch(/cli\.(js|ts)$/u);
    expect(existsSync(entry!)).toBe(true);
  });
});
