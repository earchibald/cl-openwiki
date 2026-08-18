import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/cli/commands.js";

describe("parseCommand", () => {
  it("defaults to a repository chat run", () => {
    expect(parseCommand([])).toMatchObject({
      kind: "run",
      run: { command: "chat", outputMode: "repository", print: false },
    });
  });

  it("reads the mode word and the command flag", () => {
    expect(parseCommand(["personal", "--init"])).toMatchObject({
      run: { command: "init", outputMode: "local-wiki" },
    });
  });

  it("rejects two command flags", () => {
    expect(parseCommand(["--init", "--update"])).toMatchObject({
      kind: "error",
    });
  });

  it("reads a flag value in both spellings", () => {
    expect(parseCommand(["--language", "fr"])).toMatchObject({
      run: { language: "fr" },
    });
    expect(parseCommand(["--language=fr"])).toMatchObject({
      run: { language: "fr" },
    });
  });

  it("does not read a separated flag value as a message word", () => {
    expect(
      parseCommand(["--model", "sonnet", "document", "the", "api"]),
    ).toMatchObject({
      run: { modelId: "sonnet", message: "document the api" },
    });
  });

  it("parses visualize options", () => {
    expect(
      parseCommand(["visualize", "docs", "--port", "5000", "--no-open"]),
    ).toMatchObject({
      kind: "visualize",
      visualize: { wikiPath: "docs", port: 5000, open: false },
    });
  });

  it("rejects an out-of-range port", () => {
    expect(parseCommand(["visualize", "--port", "80"])).toMatchObject({
      kind: "error",
    });
  });
});
