import { selectorRule } from "./selector-rule.mjs";

/**
 * A test changes the environment through `vi.stubEnv`, and nothing else.
 *
 * Two test files once deleted `MTM_SCRYPT_COST` and never put it back; every
 * hash in the rest of the suite then ran at sixteen times the configured cost,
 * and the services suite shares one process across files. `vi.stubEnv`
 * records what it replaced, and the shared vitest configuration restores every
 * stub before the next test (`unstubEnvs`), so a variable a test sets cannot
 * outlive it — whichever file runs next, in whatever order.
 *
 * Reported in test files and the fakes and fixtures they share: an assignment
 * to `process.env` or one of its variables, a `delete` of one, and the
 * `Object.assign`/`Reflect` spellings of the same write.
 */
const ENV = "[object.name='process'][property.name='env']";
const VARIABLE = `[object.type='MemberExpression'][object.object.name='process'][object.property.name='env']`;
const MESSAGE =
  "Change the environment with vi.stubEnv(name, value) (undefined removes it): it is restored before the next test.";

export default selectorRule("A test changes the environment through vi.stubEnv.", [
  { selector: `AssignmentExpression > MemberExpression.left${VARIABLE}`, message: MESSAGE },
  { selector: `AssignmentExpression > MemberExpression.left${ENV}`, message: MESSAGE },
  {
    selector: `UnaryExpression[operator='delete'] > MemberExpression.argument${VARIABLE}`,
    message: MESSAGE,
  },
  {
    selector:
      "CallExpression[callee.object.name=/^(Object|Reflect)$/][callee.property.name=/^(assign|set|defineProperty|deleteProperty)$/][arguments.0.object.name='process'][arguments.0.property.name='env']",
    message: MESSAGE,
  },
]);

/** Where the rule applies: every vitest suite, and what the suites share. */
export const TEST_FILES = [
  "**/*.test.{ts,tsx}",
  "packages/services/tests/**/*.ts",
  "apps/web/src/test/**/*.{ts,tsx}",
  "packages/*/src/test/**/*.ts",
  "packages/*/src/testing/**/*.ts",
  // Facet fakes under `@mtm/platform` (e.g. storage/testing).
  "packages/*/src/**/testing/**/*.ts",
];
