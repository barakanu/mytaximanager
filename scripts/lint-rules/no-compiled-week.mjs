import { selectorRule } from "./selector-rule.mjs";

/**
 * The working week is stored and edited in Settings: which weekdays are due, the driver's or a rest day is `weekInForce`'s
 * answer for a day, read from `working_weeks`. `OPERATION.workingDays` only
 * seeds a new database's first week. A screen that read it — the week page's
 * title, the Exploitation page's "fixed terms" — kept saying the compiled
 * week after the manager had changed the stored one. The seeding and terms
 * modules may read it; tests may too, to build what a fresh database holds.
 */
export default selectorRule("The working week is read from the database, not compiled in.", [
  {
    selector:
      "MemberExpression[object.name='OPERATION'][property.name='workingDays'], VariableDeclarator[init.name='OPERATION'] > ObjectPattern > Property[key.name='workingDays']",
    message:
      "OPERATION.workingDays only seeds a new database: read the week in force (weekInForce) instead.",
  },
]);

/** The modules that seed a new database's terms, which may read the compiled week. */
export const WEEK_SEEDING = [
  "packages/domain/src/operation.ts",
  "packages/domain/src/operating-terms.ts",
  "packages/database/src/owner/terms.ts",
  "packages/database/prisma/seed.ts",
  "packages/database/scripts/provision.ts",
];
