import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { isEntryPoint } from "./run-main.mjs";

const scratch = mkdtempSync(join(tmpdir(), "mtm-run-main-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A script that ends the way every script in `scripts/` does. */
function script(name, body) {
  const path = join(scratch, name);
  writeFileSync(
    path,
    `import { runMain } from ${JSON.stringify(new URL("./run-main.mjs", import.meta.url).href)};\n` +
      `export const ran = [];\n` +
      `async function main(args) { ran.push(args); ${body} }\n` +
      `await runMain(import.meta.url, main);\n`,
  );
  return path;
}

describe("isEntryPoint", () => {
  const here = "/repo/scripts/check-docs.mjs";
  const url = pathToFileURL(here).href;

  it("is the file node was asked to run, however the path was spelled", () => {
    assert.equal(isEntryPoint(url, ["node", here]), true);
    assert.equal(isEntryPoint(url, ["node", "/repo/scripts/../scripts/check-docs.mjs"]), true);
  });

  it("is not a file of the same name elsewhere, nor a test that imports it", () => {
    assert.equal(isEntryPoint(url, ["node", "/elsewhere/check-docs.mjs"]), false);
    assert.equal(isEntryPoint(url, ["node", "/repo/scripts/check-docs.test.mjs"]), false);
  });

  it("is nothing at all when node was given no file", () => {
    assert.equal(isEntryPoint(url, ["node"]), false);
  });
});

describe("runMain", () => {
  it("runs main with the arguments, and exits with the code it answers", () => {
    const path = script("finds.mjs", 'console.log(args.join(" ")); return 3;');
    const result = spawnSync(process.execPath, [path, "--fix", "x"], { encoding: "utf8" });
    assert.equal(result.stdout, "--fix x\n");
    assert.equal(result.status, 3);
  });

  it("exits 0 when main answers nothing", () => {
    const path = script("quiet.mjs", "");
    assert.equal(spawnSync(process.execPath, [path]).status, 0);
  });

  it("runs nothing when the script is imported", async () => {
    const path = script("imported.mjs", "throw new Error('ran on import');");
    const module = await import(pathToFileURL(path).href);
    assert.deepEqual(module.ran, []);
  });
});
