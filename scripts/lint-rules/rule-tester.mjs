/**
 * The one way a rule of this folder is tested: oxlint's `RuleTester`, which
 * runs the rule through the parser and the plugin runtime `pnpm lint` uses,
 * reporting through `node:test` (`describe`/`it`), over TypeScript — and JSX
 * when the rule is about markup.
 *
 * Each rule's test used to wire the tester to the runner itself, and two
 * tested their rule through a context written by hand, which proved the rule
 * against the fake rather than against the linter.
 */

import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";

RuleTester.describe = describe;
RuleTester.it = it;

/** A tester that parses TypeScript, and JSX when asked. */
export function ruleTester({ jsx = false } = {}) {
  return new RuleTester({
    languageOptions: { sourceType: "module", parserOptions: { lang: jsx ? "tsx" : "ts" } },
  });
}
