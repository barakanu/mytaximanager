import { selectorRule } from "./selector-rule.mjs";

/**
 * Money lines have one writer: `postLedgerLines` in
 * `packages/services/src/ledger/write-path.ts`, which binds each line to its
 * record and posts it in the record's transaction. A second
 * `ledgerEntry.create` elsewhere is a line the write path never saw. Tests may
 * still build fixtures by hand; production source may not.
 */
export default selectorRule("Ledger lines are inserted by the write path alone.", [
  {
    selector:
      "CallExpression[callee.type='MemberExpression'][callee.property.name=/^(create|createMany|createManyAndReturn|upsert)$/][callee.object.type='MemberExpression'][callee.object.property.name='ledgerEntry']",
    message: "Ledger lines go through postLedgerLines in write-path.ts — the only ledger insert.",
  },
]);

/** The one module that inserts ledger lines. */
export const LEDGER_WRITER = "packages/services/src/ledger/write-path.ts";
