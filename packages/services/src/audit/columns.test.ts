import { describe, expect, it } from "vitest";
import { Prisma } from "@mtm/database";
import { AUDITED_COLUMNS, type AuditEntityType } from "./columns";

/**
 * Keeps the audit trail honest against the schema.
 *
 * Adding a scalar column to an audited model and forgetting the snapshot drops
 * it from history silently — the trail keeps working, it just stops answering
 * the question. `AUDITED_COLUMNS` records a decision per column, and this test
 * fails until a new one has had that decision made.
 */

const PRISMA_ENTITIES = {
  Motorcycle: Prisma.MotorcycleScalarFieldEnum,
  MotorcyclePaper: Prisma.MotorcyclePaperScalarFieldEnum,
  DriverPaper: Prisma.DriverPaperScalarFieldEnum,
  Driver: Prisma.DriverScalarFieldEnum,
  Assignment: Prisma.AssignmentScalarFieldEnum,
  Debt: Prisma.DebtScalarFieldEnum,
  Expense: Prisma.ExpenseScalarFieldEnum,
  Revenue: Prisma.RevenueScalarFieldEnum,
  Contribution: Prisma.ContributionScalarFieldEnum,
  Repayment: Prisma.RepaymentScalarFieldEnum,
  Sale: Prisma.MotorcycleSaleScalarFieldEnum,
  Payout: Prisma.PayoutScalarFieldEnum,
  CashCount: Prisma.CashCountScalarFieldEnum,
  User: Prisma.UserScalarFieldEnum,
  Fleet: Prisma.FleetScalarFieldEnum,
  Operation: Prisma.OperationScalarFieldEnum,
  FleetSettings: Prisma.FleetSettingsScalarFieldEnum,
  Attachment: Prisma.AttachmentScalarFieldEnum,
  PeriodClosing: Prisma.PeriodClosingScalarFieldEnum,
  Task: Prisma.TaskScalarFieldEnum,
  LogEntry: Prisma.LogEntryScalarFieldEnum,
  MotorcycleStandDown: Prisma.MotorcycleStandDownScalarFieldEnum,
  MotorcycleTerms: Prisma.MotorcycleTermsScalarFieldEnum,
  DriverSuspension: Prisma.DriverSuspensionScalarFieldEnum,
  WorkingWeek: Prisma.WorkingWeekScalarFieldEnum,
  SubscriptionPayment: Prisma.SubscriptionPaymentScalarFieldEnum,
  Invitation: Prisma.InvitationScalarFieldEnum,
  PlatformSettings: Prisma.PlatformSettingsScalarFieldEnum,
} as const satisfies Partial<Record<AuditEntityType, Record<string, string>>>;

describe("audited models", () => {
  it.each(Object.keys(PRISMA_ENTITIES) as (keyof typeof PRISMA_ENTITIES)[])(
    "%s has a disposition for every scalar column",
    (entityType) => {
      const declared = Object.keys(AUDITED_COLUMNS[entityType]).sort();
      const actual = Object.values(PRISMA_ENTITIES[entityType]).sort();
      expect(declared).toEqual(actual);
    },
  );

  it("covers every entity type the trail can name", () => {
    expect(Object.keys(AUDITED_COLUMNS).sort()).toEqual(
      [...Object.keys(PRISMA_ENTITIES), "LedgerGroup", "Screen"].sort(),
    );
  });

  it("LedgerGroup declares the facts a group audit carries", () => {
    expect(AUDITED_COLUMNS.LedgerGroup).toMatchObject({
      groupId: "recorded",
      kind: "recorded",
      account: "recorded",
      amount: "recorded",
      date: "recorded",
      note: "recorded",
    });
  });

  it("never records a secret", () => {
    for (const secret of ["passwordHash", "pinHash"] as const) {
      expect(AUDITED_COLUMNS.User[secret]).not.toBe("recorded");
    }
  });
});
