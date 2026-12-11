import { selectorRule } from "./selector-rule.mjs";

/**
 * A test beside its module is a unit test: it reaches no database.
 *
 * The suites that need Postgres live under `packages/services/tests/`, which
 * resolve a disposable `_test` database, give each worker a clone of its own
 * and empty the tables between cases. A test beside its module runs in parallel with its
 * neighbours and on whatever `DATABASE_URL` says; one that opened the client
 * there would race the others' truncations, or reach the development database.
 *
 * Reported in a workspace's `src` tests (the database package's own excepted):
 * importing the client (`prisma`, `createPrismaClient`, `PrismaClient`), the
 * owner's tools, or the database suites' fixtures (`tests/support/`).
 * `Prisma`, the namespace of types and the schema's description, stays
 * importable: reading the schema is not reaching the database.
 */
const MESSAGE =
  "A test that reaches the database belongs under packages/services/tests/, beside its fixtures: a unit test beside its module has no database.";

export default selectorRule("A test beside its module reaches no database.", [
  {
    selector:
      "ImportDeclaration[source.value='@mtm/database'] > ImportSpecifier[imported.name=/^(prisma|createPrismaClient|PrismaClient)$/]",
    message: MESSAGE,
  },
  { selector: "ImportDeclaration[source.value=/^@mtm\\/database\\/owner/]", message: MESSAGE },
  { selector: "ImportDeclaration[source.value=/(^|\\/)tests\\/support\\//]", message: MESSAGE },
]);

/** The tests that sit beside their module. */
export const UNIT_TESTS = ["apps/*/src/**/*.test.{ts,tsx}", "packages/*/src/**/*.test.ts"];
