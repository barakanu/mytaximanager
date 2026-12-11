import rule from "./one-ledger-writer.mjs";
import { ruleTester } from "./rule-tester.mjs";

const refused = [{ message: /postLedgerLines/ }];

ruleTester().run("one-ledger-writer", rule, {
  valid: [
    "await postLedgerLines(tx, lines);",
    "await tx.ledgerEntry.findMany({ where });",
    "await tx.revenue.create({ data });",
  ],
  invalid: [
    { code: "await tx.ledgerEntry.create({ data });", errors: refused },
    { code: "await prisma.ledgerEntry.createMany({ data });", errors: refused },
    { code: "await tx.ledgerEntry.upsert({ where, create, update });", errors: refused },
  ],
});
