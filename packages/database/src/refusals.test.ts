import { describe, expect, it } from "vitest";
import {
  activityStartRefusal,
  isDatabaseGuaranteeViolation,
  isPermanentDatabaseRefusal,
  isUniqueViolation,
  violatesConstraint,
} from "./refusals";

/**
 * Prisma reports a unique violation in two different shapes depending on how
 * it reaches the database. Both are covered here because getting this wrong
 * does not fail loudly — it silently turns a duplicate into an unknown error,
 * and idempotence stops working without anything looking broken.
 */

/** What the classic query engine produces. */
const classicShape = {
  code: "P2002",
  meta: { target: ["clientMutationId"] },
};

/** What a driver adapter produces, reporting the raw PostgreSQL constraint. */
const adapterShape = {
  code: "P2002",
  meta: {
    driverAdapterError: {
      name: "DriverAdapterError",
      cause: {
        originalCode: "23505",
        kind: "UniqueConstraintViolation",
        constraint: { index: "revenues_one_live_per_motorcycle_day" },
        table: "revenues",
      },
    },
    modelName: "Revenue",
  },
};

describe("isUniqueViolation", () => {
  it("recognises a violation regardless of which constraint was hit", () => {
    expect(isUniqueViolation(classicShape)).toBe(true);
    expect(isUniqueViolation(adapterShape)).toBe(true);
  });

  it("matches a named constraint reported by the classic engine", () => {
    expect(isUniqueViolation(classicShape, "clientMutationId")).toBe(true);
    expect(isUniqueViolation(classicShape, "one_live_per_motorcycle_day")).toBe(false);
  });

  it("matches a named constraint reported by a driver adapter", () => {
    expect(isUniqueViolation(adapterShape, "revenues_one_live_per_motorcycle_day")).toBe(true);
    expect(isUniqueViolation(adapterShape, "clientMutationId")).toBe(false);
  });

  it("matches the index name a per-column constraint carries", () => {
    const columnConstraint = {
      code: "P2002",
      meta: {
        driverAdapterError: {
          cause: { constraint: { index: "revenues_clientMutationId_key" } },
        },
      },
    };
    expect(isUniqueViolation(columnConstraint, "clientMutationId")).toBe(true);
  });

  it("ignores anything that is not a unique violation", () => {
    expect(isUniqueViolation({ code: "P2025" }, "clientMutationId")).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation("P2002")).toBe(false);
  });

  it("reads a target given as one name, and the fields an adapter names", () => {
    expect(isUniqueViolation({ code: "P2002", meta: { target: "users_email_key" } }, "email")).toBe(
      true,
    );
    const byFields = {
      code: "P2002",
      meta: { driverAdapterError: { cause: { constraint: { fields: ["clientMutationId"] } } } },
    };
    expect(isUniqueViolation(byFields, "clientMutationId")).toBe(true);
    expect(isUniqueViolation(byFields, "number")).toBe(false);
  });

  it("tolerates a violation with no usable metadata", () => {
    expect(isUniqueViolation({ code: "P2002" })).toBe(true);
    expect(isUniqueViolation({ code: "P2002" }, "clientMutationId")).toBe(false);
    expect(isUniqueViolation({ code: "P2002", meta: null }, "x")).toBe(false);
  });
});

describe("violatesConstraint", () => {
  /**
   * An exclusion constraint is not a unique index, and Prisma reports it with
   * nothing in `meta.target`: the constraint's name only appears in the
   * message. Recognising it is what turns "two drivers on one motorcycle" into
   * a sentence on a form instead of a stack trace.
   */
  const exclusionShape = {
    code: "P2010",
    message:
      "Database error. Code: `23P01`. Message: `conflicting key value violates " +
      'exclusion constraint "assignments_do_not_overlap"`',
  };

  it("recognises a constraint named only in the message", () => {
    expect(violatesConstraint(exclusionShape, "assignments_do_not_overlap")).toBe(true);
    expect(violatesConstraint(exclusionShape, "revenues_one_live_per_motorcycle_day")).toBe(false);
  });

  it("recognises a constraint reported as metadata", () => {
    expect(violatesConstraint(adapterShape, "revenues_one_live_per_motorcycle_day")).toBe(true);
    expect(violatesConstraint(classicShape, "clientMutationId")).toBe(true);
  });

  it("says nothing about values that are not errors", () => {
    expect(violatesConstraint(null, "anything")).toBe(false);
    expect(violatesConstraint("a string", "anything")).toBe(false);
    expect(violatesConstraint(new Error("unrelated"), "anything")).toBe(false);
  });
});

describe("isDatabaseGuaranteeViolation", () => {
  it("recognises Prisma and PostgreSQL codes for CHECK and EXCLUDE", () => {
    expect(isDatabaseGuaranteeViolation({ code: "P2004" })).toBe(true);
    expect(isDatabaseGuaranteeViolation({ code: "23514" })).toBe(true);
    expect(isDatabaseGuaranteeViolation({ code: "23P01" })).toBe(true);
  });

  it("treats bare P2010 as unknown — only a named integrity SQLSTATE is permanent", () => {
    expect(isDatabaseGuaranteeViolation({ code: "P2010" })).toBe(false);
    expect(
      isDatabaseGuaranteeViolation({
        code: "P2010",
        message:
          "Database error. Code: `23P01`. Message: `conflicting key value violates " +
          'exclusion constraint "assignments_do_not_overlap"`',
      }),
    ).toBe(true);
  });

  it("recognises a CHECK reported only as the adapter's originalCode", () => {
    expect(
      isDatabaseGuaranteeViolation({
        code: "P2010",
        meta: {
          driverAdapterError: {
            cause: { originalCode: "23514", kind: "CheckConstraintViolation" },
          },
        },
      }),
    ).toBe(true);
    expect(
      isDatabaseGuaranteeViolation({
        meta: {
          driverAdapterError: { cause: { originalCode: "23P01" } },
        },
      }),
    ).toBe(true);
  });

  /**
   * A trigger that refuses a row raises `P0001` (`raise_exception`). Taken as
   * they come from Prisma 7 and the pg adapter: a statement's refusal inside
   * a known request error, and a deferred trigger's at COMMIT as the adapter's
   * own error, with nothing under `meta`.
   */
  it("recognises a trigger's refusal, from a statement and at commit", () => {
    const statement = {
      name: "PrismaClientKnownRequestError",
      code: "P2039",
      meta: {
        modelName: "Revenue",
        driverAdapterError: {
          name: "DriverAdapterError",
          cause: {
            originalCode: "P0001",
            kind: "postgres",
            code: "P0001",
            message: "A voided record cannot be modified",
          },
        },
      },
    };
    const atCommit = {
      name: "DriverAdapterError",
      cause: {
        originalCode: "P0001",
        kind: "postgres",
        code: "P0001",
        message: "A new expenses row must be posted to the ledger in the same transaction",
      },
    };
    expect(isDatabaseGuaranteeViolation(statement)).toBe(true);
    expect(isDatabaseGuaranteeViolation(atCommit)).toBe(true);
    expect(isPermanentDatabaseRefusal(atCommit)).toBe(true);
    // Another SQLSTATE at commit — a serialization failure — is worth a retry.
    expect(
      isDatabaseGuaranteeViolation({
        name: "DriverAdapterError",
        cause: { originalCode: "40001", kind: "postgres", message: "could not serialize" },
      }),
    ).toBe(false);
  });

  it("leaves unique violations and unknowns to other helpers", () => {
    expect(isDatabaseGuaranteeViolation(classicShape)).toBe(false);
    expect(isDatabaseGuaranteeViolation(new TypeError("boom"))).toBe(false);
    expect(isDatabaseGuaranteeViolation(null)).toBe(false);
    expect(isDatabaseGuaranteeViolation({ code: "P2025" })).toBe(false);
  });
});

describe("isPermanentDatabaseRefusal", () => {
  it("covers both unique indexes and integrity guarantees", () => {
    expect(isPermanentDatabaseRefusal(classicShape)).toBe(true);
    expect(isPermanentDatabaseRefusal({ code: "23514" })).toBe(true);
    expect(isPermanentDatabaseRefusal(new TypeError("blip"))).toBe(false);
  });
});

describe("activityStartRefusal", () => {
  const said =
    "revenues_dated_from_the_activity_start: the activity starts on 2026-03-01; revenues.date is dated 2026-02-27";

  it("reads the first day back from the trigger's refusal, in either shape", () => {
    expect(
      activityStartRefusal({
        code: "P2010",
        meta: {
          driverAdapterError: {
            cause: { originalCode: "23514", kind: "postgres", originalMessage: said },
          },
        },
      }),
    ).toBe("2026-03-01");
    expect(activityStartRefusal(new Error(said))).toBe("2026-03-01");
  });

  it("answers null for any other refusal, and for one that does not say the day", () => {
    expect(activityStartRefusal({ code: "23514", message: "expenses_amount_positive" })).toBeNull();
    expect(
      activityStartRefusal(new Error("drivers_dated_from_the_activity_start: refused")),
    ).toBeNull();
    expect(activityStartRefusal(null)).toBeNull();
  });
});
