import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import * as revert from "../../src/audit/revert";
import * as cashCounts from "../../src/documents/cash-counts";
import * as advances from "../../src/documents/advances";
import * as contributions from "../../src/documents/contributions";
import * as debts from "../../src/documents/debts";
import * as expenseDetails from "../../src/documents/expense-details";
import * as expenses from "../../src/documents/expenses";
import * as payouts from "../../src/documents/payouts";
import * as repayments from "../../src/documents/repayments";
import * as revenues from "../../src/documents/revenues";
import * as sales from "../../src/documents/sales";
import * as closing from "../../src/ledger/closing";
import * as movements from "../../src/ledger/movements";
import type { Actor } from "../../src/shared/actor";
import {
  createManagingPartner,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";

/**
 * Who may write the books, asked by the services themselves.
 *
 * The web app refuses a partner before any of these is reached, to decide what
 * the partner is shown. The services refuse again, because they decide what
 * happens: a script, a second app or a server action that forgot its guard
 * must meet the same answer. A partner records their own contributions and
 * nothing else; a managing partner holds a manager's powers.
 *
 * The table below is checked against what the modules export: a writer added
 * to the books without a row here fails the first test, so none can ship
 * without its refusal proven.
 */

const DAY = toBusinessDay("2026-09-07");
const SOME_ID = "00000000-0000-7000-8000-000000000001";
const REASON = "typed twice";

let partner: Actor;

beforeEach(async () => {
  await resetDatabase();
  partner = await createPartner();
});

const revenue = () => ({
  clientMutationId: mutationId(),
  motorcycleId: SOME_ID,
  date: DAY,
  amount: 6_000,
  type: "FULL_DAY" as const,
  reason: null,
});
const expense = () => ({
  clientMutationId: mutationId(),
  date: DAY,
  category: "FUEL" as const,
  amount: 4_000,
  account: "CASH" as const,
  description: "Fuel",
});
const sale = () => ({
  clientMutationId: mutationId(),
  motorcycleId: SOME_ID,
  date: DAY,
  amount: 200_000,
  account: "CASH" as const,
});
const payout = () => ({
  clientMutationId: mutationId(),
  partnerId: SOME_ID,
  date: DAY,
  amount: 10_000,
  account: "CASH" as const,
});
const debt = () => ({
  clientMutationId: mutationId(),
  type: "SUPPLIER" as const,
  counterparty: "Garage",
  initialAmount: 50_000,
  contractedOn: DAY,
});
const repayment = () => ({
  clientMutationId: mutationId(),
  debtId: SOME_ID,
  date: DAY,
  amount: 5_000,
  account: "CASH" as const,
});

/** The modules that write the books, as the services lay them out. */
const WRITING_MODULES = {
  advances,
  cashCounts,
  contributions,
  debts,
  expenseDetails,
  expenses,
  payouts,
  repayments,
  revenues,
  sales,
  closing,
  movements,
  revert,
};

/** What a writer is called: every function a person's request reaches to change the books. */
const WRITER = /^(record|correct|void|update|create|restore|close|revert|writeOff)[A-Z]/;

const SNAPSHOT = { lineageId: SOME_ID };

/**
 * Every writer, called as a partner would call it: on a record of the fleet,
 * or on a contribution of another partner.
 */
const WRITES: Readonly<Record<string, (actor: Actor) => Promise<unknown>>> = {
  recordRevenue: (actor) => revenues.recordRevenue(revenue(), actor),
  recordRevenueWithTakingsCost: (actor) =>
    revenues.recordRevenueWithTakingsCost(
      {
        ...revenue(),
        takingsCost: { category: "FUEL", amount: 1_000, description: "Fuel" },
      },
      actor,
    ),
  correctRevenue: (actor) => revenues.correctRevenue(SOME_ID, revenue(), REASON, actor),
  voidRevenue: (actor) => revenues.voidRevenue(SOME_ID, REASON, actor),
  restoreRevenue: (actor) =>
    revenues.restoreRevenue(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  recordExpense: (actor) => expenses.recordExpense(expense(), actor),
  correctExpense: (actor) => expenses.correctExpense(SOME_ID, expense(), REASON, actor),
  voidExpense: (actor) => expenses.voidExpense(SOME_ID, REASON, actor),
  restoreExpense: (actor) =>
    expenses.restoreExpense(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  updateExpenseDetails: (actor) =>
    expenseDetails.updateExpenseDetails(
      { id: SOME_ID, description: "Fuel", reason: REASON },
      actor,
    ),
  restoreExpenseDetails: (actor) =>
    expenseDetails.restoreExpenseDetails(SOME_ID, { description: "Fuel" }, REASON, actor),
  recordMotorcycleSale: (actor) => sales.recordMotorcycleSale(sale(), actor),
  correctMotorcycleSale: (actor) => sales.correctMotorcycleSale(SOME_ID, sale(), REASON, actor),
  voidMotorcycleSale: (actor) => sales.voidMotorcycleSale(SOME_ID, REASON, actor),
  restoreMotorcycleSale: (actor) =>
    sales.restoreMotorcycleSale(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  recordPayout: (actor) => payouts.recordPayout(payout(), actor),
  correctPayout: (actor) => payouts.correctPayout(SOME_ID, payout(), REASON, actor),
  voidPayout: (actor) => payouts.voidPayout(SOME_ID, REASON, actor),
  restorePayout: (actor) => payouts.restorePayout(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  createDebt: (actor) => debts.createDebt(debt(), actor),
  correctDebt: (actor) => debts.correctDebt(SOME_ID, debt(), REASON, actor),
  voidDebt: (actor) => debts.voidDebt(SOME_ID, REASON, actor),
  restoreDebt: (actor) => debts.restoreDebt(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  updateDebtDetails: (actor) =>
    debts.updateDebtDetails({ id: SOME_ID, dueOn: null, reason: REASON }, actor),
  restoreDebtDetails: (actor) =>
    debts.restoreDebtDetails(SOME_ID, { dueOn: null, description: null }, REASON, actor),
  writeOffAdvance: (actor) => advances.writeOffAdvance({ id: SOME_ID, reason: REASON }, actor),
  writeOffAdvances: (actor) =>
    db.$transaction((tx) =>
      advances.writeOffAdvances(tx, [SOME_ID], { actor, reason: REASON, now: new Date() }),
    ),
  restoreDebtWriteOff: (actor) =>
    advances.restoreDebtWriteOff(SOME_ID, { writtenOffAt: null }, REASON, actor),
  recordRepayment: (actor) => repayments.recordRepayment(repayment(), actor),
  correctRepayment: (actor) => repayments.correctRepayment(SOME_ID, repayment(), REASON, actor),
  voidRepayment: (actor) => repayments.voidRepayment(SOME_ID, REASON, actor),
  restoreRepayment: (actor) =>
    repayments.restoreRepayment(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  recordTransfer: (actor) =>
    movements.recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 1_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      actor,
    ),
  recordAdjustment: (actor) =>
    movements.recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 1_000,
        reason: "found in the till",
      },
      actor,
    ),
  voidLedgerGroup: (actor) => movements.voidLedgerGroup(SOME_ID, REASON, actor),
  recordCashCount: (actor) =>
    cashCounts.recordCashCount(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        counted: 1_000,
        note: "short",
      },
      actor,
    ),
  correctCashCount: (actor) =>
    cashCounts.correctCashCount(
      SOME_ID,
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        counted: 1_000,
        note: "short",
      },
      REASON,
      actor,
    ),
  voidCashCount: (actor) => cashCounts.voidCashCount(SOME_ID, REASON, actor),
  restoreCashCount: (actor) =>
    cashCounts.restoreCashCount(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
  closePeriod: (actor) => closing.closePeriod(DAY, actor),
  revertChange: (actor) => revert.revertChange(SOME_ID, REASON, actor),
  // A partner's own apport is theirs to write; another partner's is not.
  recordContribution: (actor) =>
    contributions.recordContribution(
      { clientMutationId: mutationId(), date: DAY, partnerId: SOME_ID, amount: 10_000 },
      actor,
    ),
  correctContribution: (actor) =>
    contributions.correctContribution(
      SOME_ID,
      { clientMutationId: mutationId(), date: DAY, partnerId: SOME_ID, amount: 10_000 },
      REASON,
      actor,
    ),
  voidContribution: async (actor) => {
    const owner = await createPartner(`owner-${crypto.randomUUID()}@test.local`);
    const { contribution } = await contributions.recordContribution(
      { clientMutationId: mutationId(), date: DAY, partnerId: owner.id, amount: 10_000 },
      owner,
    );
    return contributions.voidContribution(contribution.id, REASON, actor);
  },
  restoreContribution: (actor) =>
    contributions.restoreContribution(SOME_ID, SNAPSHOT, REASON, actor, mutationId()),
};

it("has a row for every writer the books' modules export, and no other", () => {
  const exported = Object.values(WRITING_MODULES)
    .flatMap((module) => Object.entries(module))
    .filter(([name, value]) => typeof value === "function" && WRITER.test(name))
    .map(([name]) => name);
  expect(Object.keys(WRITES).sort()).toEqual(exported.sort());
});

/** What the books hold, to prove a refused write left them as they were. */
async function books() {
  const [lines, events, voided] = await Promise.all([
    db.ledgerEntry.count(),
    // Role-gate refusals write AUTHORIZATION_DENIED; those are the refusal,
    // not a change to the books.
    db.auditEvent.count({ where: { action: { not: "AUTHORIZATION_DENIED" } } }),
    db.contribution.count({ where: { voidedAt: { not: null } } }),
  ]);
  return { lines, events, voided };
}

describe("a partner is refused every write but their own contribution", () => {
  it.each(Object.entries(WRITES))("%s", async (name, write) => {
    // The one row that sets something up first writes it before it is refused.
    const before = name === "voidContribution" ? null : await books();
    await expect(write(partner)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    if (before) expect(await books()).toEqual(before);
    else expect((await books()).voided).toBe(0);
  });
});

describe("a managing partner holds the manager's powers", () => {
  it.each(Object.entries(WRITES))("%s", async (_name, write) => {
    const managing = await createManagingPartner();
    // Whatever else the write meets — a record that is not there, a figure
    // refused — it is not refused for who asks.
    const outcome = await write(managing).then(
      () => null,
      (error: unknown) => error,
    );
    expect(outcome).not.toMatchObject({ code: "NOT_AUTHORISED" });
  });

  it("records the day's work, as its author", async () => {
    const managing = await createManagingPartner();
    const motorcycle = await createMotorcycle();
    const { revenue: written } = await revenues.recordRevenue(
      { ...revenue(), motorcycleId: motorcycle.id },
      managing,
    );
    expect(written.createdBy?.id).toBe(managing.id);
  });
});
