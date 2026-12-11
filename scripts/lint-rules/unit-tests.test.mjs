import rule from "./unit-tests.mjs";
import { ruleTester } from "./rule-tester.mjs";

const tester = ruleTester();
const refused = [{ message: /packages\/services\/tests/ }];

tester.run("unit-tests", rule, {
  valid: [
    'import { Prisma } from "@mtm/database";',
    'import type { MotorcycleModel } from "@mtm/database";',
    'import { encodeCursor } from "./keyset";',
    'import { FakeObjectStore } from "@mtm/platform/storage/testing";',
  ],
  invalid: [
    { code: 'import { prisma } from "@mtm/database";', errors: refused },
    { code: 'import { Prisma, createPrismaClient } from "@mtm/database";', errors: refused },
    { code: 'import { truncateAll } from "@mtm/database/owner";', errors: refused },
    { code: 'import { db, resetDatabase } from "../../tests/support/helpers";', errors: refused },
  ],
});
