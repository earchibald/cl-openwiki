import { describe, expect, it } from "vitest";
import { adaptPrompt, adaptToolNames } from "../src/agent/adapt.js";
import { CODE_SYSTEM_PROMPTS } from "../src/agent/prompts/code.js";
import { PERSONAL_SYSTEM_PROMPTS } from "../src/agent/prompts/personal.js";

describe("adaptToolNames", () => {
  it("maps every DeepAgents tool onto its Claude Code equivalent", () => {
    expect(adaptToolNames("use write_file, edit_file, read_file")).toBe(
      "use Write, Edit, Read",
    );
    expect(adaptToolNames("run execute and task")).toBe("run Bash and Task");
  });

  it("leaves ordinary prose alone", () => {
    expect(adaptToolNames("the executable lists false positives")).toBe(
      "the executable lists false positives",
    );
  });
});

describe("adaptPrompt", () => {
  const repository = adaptPrompt(CODE_SYSTEM_PROMPTS.init, "repository");
  const personal = adaptPrompt(PERSONAL_SYSTEM_PROMPTS.init, "local-wiki");

  it("keeps the openwiki prefix on a repository run", () => {
    expect(repository).toContain("openwiki/quickstart.md");
    expect(repository).not.toContain("/openwiki/quickstart.md");
  });

  it("drops the root anchor on a personal run", () => {
    expect(personal).toContain("quickstart.md");
    expect(personal).not.toMatch(/(^|\s)\/quickstart\.md/u);
  });

  it("removes every virtual filesystem reference", () => {
    for (const prompt of [repository, personal]) {
      expect(prompt).not.toMatch(/virtual/iu);
    }
  });

  it("leaves no DeepAgents tool name behind", () => {
    for (const prompt of [repository, personal]) {
      expect(prompt).not.toMatch(/\b(write_file|edit_file|read_file)\b/u);
    }
  });
});
