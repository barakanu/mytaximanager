import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveTool } from "./resolve-tool.mjs";

describe("resolveTool", () => {
  it("returns an absolute path for a system binary", () => {
    const git = resolveTool("git");
    assert.match(git, /^\/.+\/git$/);
  });

  it("refuses a path-shaped name", () => {
    assert.throws(() => resolveTool("/usr/bin/git"), /bare name/);
  });
});
