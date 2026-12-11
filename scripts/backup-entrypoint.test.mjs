/**
 * Holds the backup image's copy of the accepted attachment types to the
 * domain's table.
 *
 * A restore puts every object back with a content type, and the store serves
 * that type on every download; the shell reads it from the key's extension
 * (`content_type` in docker/backup-entrypoint.sh), because the image has no
 * Node to ask the domain. The table it copies is `ACCEPTED` in
 * packages/domain/src/attachments.ts. A type added there and not here would be
 * restored as `application/octet-stream`, and a photograph would download as a
 * file nobody can open.
 *
 * The function is run by `sh` as the image runs it, not read as text.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(join(root, file), "utf8");

/** content type → extension, as the domain's table rows spell them. */
const accepted = new Map(
  [
    ...read("packages/domain/src/attachments.ts").matchAll(
      /^\s*"([a-z]+\/[a-z0-9.+-]+)": \{\s*extension: "([a-z0-9]+)"/gm,
    ),
  ].map(([, type, extension]) => [type, extension]),
);

const entrypoint = read("docker/backup-entrypoint.sh");
const contentTypeFunction = /^content_type\(\) \{\n[\s\S]*?\n\}\n/m.exec(entrypoint)?.[0];

/** What the image's `content_type` answers for a key. */
function contentTypeOf(key) {
  const result = spawnSync("sh", ["-c", `${contentTypeFunction}\ncontent_type "$1"`, "sh", key], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

const FALLBACK = "application/octet-stream";

describe("the backup image's content types", () => {
  it("are read from both files", () => {
    assert.ok(accepted.size >= 5, `read ${accepted.size} types from the domain's table`);
    assert.ok(contentTypeFunction, "no content_type() in docker/backup-entrypoint.sh");
  });

  it("restore every type the domain accepts under the extension its keys end in", () => {
    for (const [type, extension] of accepted) {
      const key = `2026-09/2026-09-27/0198f0a2-7c1e-7d3a-9b1e-2f4c6a8e0b1d.${extension}`;
      assert.equal(contentTypeOf(key), type, key);
      assert.equal(contentTypeOf(key.toUpperCase()), type, key.toUpperCase());
    }
  });

  it("name no type the domain does not accept", () => {
    const named = [...contentTypeFunction.matchAll(/echo (\S+)/g)].map(([, type]) => type);
    assert.deepEqual(
      named.filter((type) => type !== FALLBACK && !accepted.has(type)),
      [],
    );
  });

  it("fall back to a type that downloads as a file", () => {
    assert.equal(contentTypeOf("2026-09/2026-09-27/unknown.bin"), FALLBACK);
  });
});
