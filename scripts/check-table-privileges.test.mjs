import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { privilegeTableNames, problemsWith, schemaTables } from "./check-table-privileges.mjs";

const schema = `
model Revenue {
  id String
  @@map("revenues")
}

model Expense {
  id String
  @@map("expenses")
}
`;

const provision = `
const TABLE_PRIVILEGES: Readonly<Record<string, readonly Privilege[]>> = {
  revenues: UPDATED_IN_PLACE,
  expenses: UPDATED_IN_PLACE,
  _prisma_migrations: [],
};
`;

describe("schemaTables", () => {
  it("collects every @@map name", () => {
    assert.deepEqual(schemaTables(schema), ["expenses", "revenues"]);
  });

  it("names a model with no @@map after the model, as Prisma does", () => {
    const unmapped = `${schema}
model Task {
  id String
}
`;
    assert.deepEqual(schemaTables(unmapped), ["expenses", "revenues", "Task"]);
  });
});

describe("privilegeTableNames", () => {
  it("reads keys from the TABLE_PRIVILEGES object", () => {
    assert.deepEqual(privilegeTableNames(provision), [
      "_prisma_migrations",
      "expenses",
      "revenues",
    ]);
  });
});

describe("problemsWith", () => {
  it("accepts a complete map", () => {
    assert.deepEqual(problemsWith(schema, provision), []);
  });

  it("refuses a mapped table with no privilege entry", () => {
    const incomplete = provision.replace(/\n\s*expenses: UPDATED_IN_PLACE,/, "");
    const problems = problemsWith(schema, incomplete);
    assert.ok(problems.some((line) => /expenses/.test(line)));
  });

  it("refuses a model with no @@map that the map does not name", () => {
    const problems = problemsWith(`${schema}\nmodel Task {\n  id String\n}\n`, provision);
    assert.ok(problems.some((line) => /Task/.test(line)));
  });

  it("refuses an entry no model maps to, so a misspelt key is caught before provisioning", () => {
    const misspelt = provision.replace("expenses:", "expences:");
    const problems = problemsWith(schema, misspelt);
    assert.ok(problems.some((line) => /expences/.test(line)));
    assert.ok(problems.some((line) => /expenses/.test(line)));
  });
});
