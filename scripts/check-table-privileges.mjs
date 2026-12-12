/**
 * Keeps `TABLE_PRIVILEGES` in step with every Prisma table.
 *
 * Provision already refuses a live table with no grant entry. That only runs
 * when someone provisions. A migration can land, tests can stay green on a
 * database that was provisioned earlier, and the new table is never named in
 * `TABLE_PRIVILEGES` until production migrate fails. This check reads the
 * schema and the privilege map and refuses the commit instead — in both
 * directions, because a misspelt key leaves the real table without a grant
 * just as surely as a missing one.
 *
 *   node scripts/check-table-privileges.mjs
 *
 * Pure helpers are exported so the sibling test can pin the rule without the
 * file system. `_prisma_migrations` is allowed in the map without a model: the
 * migrate role owns it; the app role gets an empty grant on purpose.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runMain } from "./lib/run-main.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Tables the map may name although no model declares them. */
const TABLES_WITHOUT_A_MODEL = new Set(["_prisma_migrations"]);

/**
 * Every table a Prisma schema declares: a model's `@@map("…")` name, or the
 * model's own name when it has none — Prisma then names the table after the
 * model, and a model that forgot its `@@map` is exactly the one a check that
 * read only `@@map` would miss.
 */
export function schemaTables(schema) {
  const names = new Set();
  for (const match of schema.matchAll(/^model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([\s\S]*?)^\}/gm)) {
    const mapped = /@@map\("([^"]+)"\)/.exec(match[2]);
    names.add(mapped ? mapped[1] : match[1]);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Keys of the `TABLE_PRIVILEGES` object the application role is granted from.
 *
 * Parsed as text so the check does not execute the provisioner (it opens a
 * database). The object is a flat `name: PRIVILEGE` map.
 */
export function privilegeTableNames(source) {
  const start = source.indexOf("const TABLE_PRIVILEGES");
  if (start < 0) throw new Error("TABLE_PRIVILEGES declaration not found");
  const brace = source.indexOf("{", start);
  if (brace < 0) throw new Error("TABLE_PRIVILEGES body not found");
  let depth = 0;
  let end = -1;
  for (let i = brace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error("TABLE_PRIVILEGES body is unclosed");
  const body = source.slice(brace + 1, end);
  const names = new Set();
  for (const line of body.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
    const name = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:/);
    if (name) names.add(name[1]);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Problems when the schema and the map disagree; empty when they match. */
export function problemsWith(schema, provisionSource) {
  const declared = new Set(schemaTables(schema));
  const privileged = new Set(privilegeTableNames(provisionSource));
  const missing = [...declared]
    .filter((name) => !privileged.has(name))
    .sort((a, b) => a.localeCompare(b));
  const unknown = [...privileged]
    .filter((name) => !declared.has(name) && !TABLES_WITHOUT_A_MODEL.has(name))
    .sort((a, b) => a.localeCompare(b));
  const problems = [];
  if (missing.length > 0) {
    problems.push(
      `No privileges are declared for ${missing.join(", ")}.`,
      "Add each table to TABLE_PRIVILEGES in packages/database/src/owner/app-role.ts.",
    );
  }
  if (unknown.length > 0) {
    problems.push(
      `TABLE_PRIVILEGES names ${unknown.join(", ")}, which no model maps to.`,
      "A misspelt entry leaves the real table without a grant: fix the name or drop the entry.",
    );
  }
  return problems;
}

function main() {
  const schema = readFileSync(join(root, "packages/database/prisma/schema.prisma"), "utf8");
  const provision = readFileSync(join(root, "packages/database/src/owner/app-role.ts"), "utf8");
  const problems = problemsWith(schema, provision);
  for (const problem of problems) console.error(problem);
  return problems.length === 0 ? 0 : 1;
}

await runMain(import.meta.url, main);
