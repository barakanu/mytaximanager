import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet } from "@mtm/database";
import { toBusinessDay } from "@mtm/domain";
import { closePeriod } from "../../src/ledger/closing";
import { listEntityHistory, liveDocumentId } from "../../src/audit/history";
import { isRevertible } from "../../src/audit/revert";
import { correctRevenue, recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { recordExpense, correctExpense } from "../../src/documents/expenses";
import { requireChangeReason } from "../../src/audit/events";
import { AppError } from "@mtm/domain/errors";
import { setWeeklyDigest } from "../../src/identity/preferences";
import { signupFleet } from "../../src/identity/signup";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Corrections leave a human trail: who, when, why, before and after.
 *
 * Money stays append-only — a correction voids and writes a successor under the
 * same lineage — and the audit event is what a manager reads to understand it.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("requireChangeReason", () => {
  it("refuses a blank comment", () => {
    expect(() => requireChangeReason("")).toThrow(AppError);
    expect(() => requireChangeReason("   ")).toThrow(AppError);
    expect(requireChangeReason(" typed wrong ")).toBe("typed wrong");
  });
});

describe("correcting a day's takings", () => {
  it("voids the original, posts a successor on the same lineage, and audits CORRECT", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY, 6_000);

    const { revenue, alreadyRecorded } = await correctRevenue(
      original.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 7_000,
        type: "FULL_DAY",
      },
      "driver paid seven not six",
      manager,
    );

    expect(alreadyRecorded).toBe(false);
    expect(revenue.amount).toBe(7_000);
    expect(revenue.lineageId).toBe(original.lineageId ?? original.id);
    expect(revenue.correctsId).toBe(original.id);

    const voided = await db.revenue.findUniqueOrThrow({ where: { id: original.id } });
    expect(voided.voidedAt).not.toBeNull();
    expect(voided.voidReason).toBe("driver paid seven not six");

    const history = await listEntityHistory("Revenue", revenue.lineageId, manager, 50);
    expect(history.map((event) => event.action)).toContain("CORRECT");
    const correct = history.find((event) => event.action === "CORRECT")!;
    expect(correct.reason).toBe("driver paid seven not six");
    expect(correct.actor?.id).toBe(managerId);
    expect(correct.lineageId).toBe(revenue.lineageId);
  });

  it("replays the same correction mutation id without a second successor", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY);
    const clientMutationId = mutationId();
    const input = {
      clientMutationId,
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: 8_000,
      type: "FULL_DAY" as const,
    };

    const first = await correctRevenue(original.id, input, "recount", manager);
    const second = await correctRevenue(original.id, input, "recount", manager);

    expect(second.alreadyRecorded).toBe(true);
    expect(second.revenue.id).toBe(first.revenue.id);
    expect(await db.revenue.count({ where: { lineageId: first.revenue.lineageId } })).toBe(2);
  });

  it("posts the successor's lines on the first open day when the books are closed", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY);
    await closePeriod(DAY, manager);

    const { revenue } = await correctRevenue(
      original.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 9_000,
        type: "FULL_DAY",
      },
      "closed-day correction",
      manager,
    );

    const lines = await db.ledgerEntry.findMany({
      where: { revenueId: revenue.id, kind: { not: "REVERSAL" } },
    });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.date.toISOString().slice(0, 10) > DAY).toBe(true);
      expect(line.occurredOn?.toISOString().slice(0, 10)).toBe(DAY);
    }
  });

  it("refuses a correction without a reason", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY);
    await expect(
      correctRevenue(
        original.id,
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: DAY,
          amount: 5_000,
          type: "FULL_DAY",
        },
        "  ",
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });
  });
});

describe("correcting an expense", () => {
  const fuel = (amount: number, clientMutationId = mutationId()) => ({
    clientMutationId,
    date: DAY,
    category: "FUEL" as const,
    amount,
    account: "CASH" as const,
    description: "Fuel",
  });

  it("answers a correction racing its twin as one applied and one duplicate", async () => {
    const { expense } = await recordExpense(fuel(2_000), manager);
    const input = fuel(3_000);

    const answers = await Promise.all([
      correctExpense(expense.id, input, "misread the pump", manager),
      correctExpense(expense.id, input, "misread the pump", manager),
    ]);

    expect(answers.map((answer) => answer.alreadyRecorded).sort()).toEqual([false, true]);
    expect(answers[0].expense.id).toBe(answers[1].expense.id);
    expect(await db.expense.count({ where: { lineageId: expense.lineageId } })).toBe(2);
  });

  it("refuses a mutation id spent on another record as a correction of this one", async () => {
    const { expense } = await recordExpense(fuel(2_000), manager);
    const spent = fuel(3_000);
    await recordExpense(spent, manager);

    await expect(
      correctExpense(expense.id, spent, "misread the pump", manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
    const live = await db.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(live.voidedAt).toBeNull();
  });
});

describe("voiding leaves a VOID audit", () => {
  it("records reason and lineage on the trail", async () => {
    const motorcycle = await createMotorcycle();
    const revenue = await takings(manager, motorcycle.id, DAY);
    await voidRevenue(revenue.id, "typed twice", manager);

    const history = await listEntityHistory(
      "Revenue",
      revenue.lineageId ?? revenue.id,
      manager,
      50,
    );
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      action: "VOID",
      reason: "typed twice",
      lineageId: revenue.lineageId ?? revenue.id,
      actor: { id: managerId },
    });
  });
});

describe("master-data updates require a reason", () => {
  it("refuses an expense detail change without a comment", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    );
    await expect(
      updateExpenseDetails({ id: expense.id, description: "Petrol", reason: "" }, manager),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });
  });

  it("records the reason on an expense detail update", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    );
    await updateExpenseDetails(
      { id: expense.id, description: "Petrol", supplier: "Station", reason: "filled in at desk" },
      manager,
    );
    const history = await listEntityHistory("Expense", expense.lineageId, manager, 50);
    expect(history).toEqual([
      expect.objectContaining({
        action: "UPDATE",
        reason: "filled in at desk",
        lineageId: expense.lineageId,
      }),
    ]);
  });
});

describe("recordRevenue sets lineage to its own id", () => {
  it("backfills the lineage through the insert trigger", async () => {
    const motorcycle = await createMotorcycle();
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 6_000,
        type: "FULL_DAY",
      },
      manager,
    );
    expect(revenue.lineageId).toBe(revenue.id);
    expect(revenue.correctsId).toBeNull();
  });
});

describe("liveDocumentId", () => {
  it("names the live successor after a correction, and nothing after a pure void", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY, 6_000);
    expect(await liveDocumentId("Revenue", original.lineageId ?? original.id, manager)).toBe(
      original.id,
    );

    const { revenue } = await correctRevenue(
      original.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 7_000,
        type: "FULL_DAY",
      },
      "recount",
      manager,
    );
    expect(await liveDocumentId("Revenue", revenue.lineageId, manager)).toBe(revenue.id);

    await voidRevenue(revenue.id, "typed twice", manager);
    expect(await liveDocumentId("Revenue", revenue.lineageId, manager)).toBeNull();
    expect(await liveDocumentId("Motorcycle", motorcycle.id, manager)).toBeNull();
  });
});

describe("who reads a trail, and how much of it", () => {
  it("an account's trail is its holder's and a manager's, and refused to anyone else", async () => {
    const partner = await createPartner();
    const other = await createPartner("other-partner@test.local");
    await setWeeklyDigest(partner, false);

    const own = await listEntityHistory("User", partner.id, partner, 50);
    expect(own.map((event) => event.action)).toEqual(["UPDATE"]);
    expect(await listEntityHistory("User", partner.id, manager, 50)).toHaveLength(1);
    await expect(listEntityHistory("User", partner.id, other, 50)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await expect(liveDocumentId("User", partner.id, other)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("refuses another fleet's manager who only holds the account id", async () => {
    const partner = await createPartner("trail-target@test.local");
    const elsewhere = await signupFleet({
      name: "Elsewhere",
      fleetName: "Trail cabs",
      username: "elsewhere-trail",
      email: "elsewhere-trail@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    const stranger: Actor = {
      id: elsewhere.userId,
      fleetId: elsewhere.fleetId,
      role: "MANAGER_PARTNER",
    };
    enterFleet(stranger.fleetId);
    await expect(listEntityHistory("User", partner.id, stranger, 50)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "settings.account" },
    });
  });

  it("the fleet's books are read by anyone signed in", async () => {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle();
    const revenue = await takings(manager, motorcycle.id, DAY);
    await voidRevenue(revenue.id, "typed twice", manager);

    expect(await listEntityHistory("Revenue", revenue.lineageId!, partner, 50)).toHaveLength(1);
    expect(await liveDocumentId("Revenue", revenue.lineageId!, partner)).toBeNull();
  });

  it("keeps the latest changes when the trail is longer than the page, oldest first", async () => {
    const partner = await createPartner();
    for (const enabled of [false, true, false]) await setWeeklyDigest(partner, enabled);

    const all = await listEntityHistory("User", partner.id, partner, 50);
    const latest = await listEntityHistory("User", partner.id, partner, 2);
    expect(all).toHaveLength(3);
    expect(latest.map((event) => event.id)).toEqual(all.slice(1).map((event) => event.id));
  });
});

describe("which changes a restore is offered for", () => {
  it("an update, a void, a correction or a revert that left a prior state", () => {
    for (const action of ["UPDATE", "VOID", "CORRECT", "REVERT"] as const) {
      expect(
        isRevertible({ action, entityType: "Driver", before: { hadName: true, status: "LEFT" } }),
        action,
      ).toBe(true);
    }
  });

  it("not a creation, a closing or a one-way act, nor a change with nothing to go back to", () => {
    for (const action of ["CREATE", "PERIOD_CLOSED", "ANONYMIZE", "PASSWORD_RESET"] as const) {
      expect(isRevertible({ action, entityType: "Driver", before: { status: "ACTIVE" } })).toBe(
        false,
      );
    }
    expect(isRevertible({ action: "UPDATE", entityType: "Driver", before: null })).toBe(false);
  });

  it("never anything on an account, whatever its snapshot holds", () => {
    expect(isRevertible({ action: "UPDATE", entityType: "User", before: { locale: "en" } })).toBe(
      false,
    );
  });
});
