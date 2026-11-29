import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { isFormatted } from "./check-prisma-format.mjs";

const scratch = mkdtempSync(join(tmpdir(), "mtm-schema-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SCHEMA = "model Ride {\n  id String @id\n}\n";
const schema = join(scratch, "schema.prisma");
writeFileSync(schema, SCHEMA);

describe("isFormatted", () => {
  it("passes a schema the formatter leaves as it is", () => {
    assert.equal(
      isFormatted(schema, () => undefined),
      true,
    );
  });

  it("fails a schema the formatter would change, and leaves it unchanged", () => {
    const realign = (path) =>
      writeFileSync(path, readFileSync(path, "utf8").replace("  id", "  id "));
    assert.equal(isFormatted(schema, realign), false);
    assert.equal(readFileSync(schema, "utf8"), SCHEMA);
  });

  it("formats a copy, and removes it even when the formatter fails", () => {
    let formatted;
    assert.throws(
      () =>
        isFormatted(schema, (path) => {
          formatted = path;
          throw new Error("prisma: schema error");
        }),
      /schema error/,
    );
    assert.notEqual(formatted, schema);
    assert.equal(existsSync(dirname(formatted)), false);
    assert.equal(readFileSync(schema, "utf8"), SCHEMA);
  });
});
