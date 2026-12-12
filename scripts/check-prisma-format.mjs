/**
 * Fails when `packages/database/prisma/schema.prisma` is not formatted.
 *
 * `prisma format` has no `--check`, and an unformatted schema makes every
 * later diff unreadable: adding one attribute to a field re-aligns the whole
 * model, so a one-line change arrives as forty. This formats a throwaway copy
 * and compares, leaving the real file alone.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveTool } from "./lib/resolve-tool.mjs";
import { runMain } from "./lib/run-main.mjs";

const SCHEMA = "packages/database/prisma/schema.prisma";

/** Formats a schema file in place, as `pnpm format` does. */
function prismaFormat(path) {
  execFileSync(
    resolveTool("pnpm"),
    ["--filter", "@mtm/database", "exec", "prisma", "format", "--schema", path],
    {
      stdio: "pipe",
    },
  );
}

/**
 * Whether formatting would leave the schema as it is. `format` rewrites the
 * file it is given, and is given a copy in a scratch directory that is removed
 * whatever happens, so the schema itself is never touched.
 */
export function isFormatted(schema, format = prismaFormat) {
  const scratch = mkdtempSync(join(tmpdir(), "mtm-schema-"));
  const copy = join(scratch, "schema.prisma");
  try {
    copyFileSync(schema, copy);
    format(copy);
    return readFileSync(copy, "utf8") === readFileSync(schema, "utf8");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function main() {
  if (isFormatted(SCHEMA)) return 0;
  console.error(`${SCHEMA} is not formatted. Run \`pnpm format\`.`);
  return 1;
}

await runMain(import.meta.url, main);
