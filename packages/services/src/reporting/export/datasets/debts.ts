import { prisma, type Prisma } from "@mtm/database";
import {
  type BusinessDay,
  addDays,
  businessDayToDate,
  dateToBusinessDay,
  happenedBy,
  stoodAtEndOf,
  toMajorString,
} from "@mtm/domain";
import { afterRecorded, csvDataset, dayOf } from "../writer";

const DEBT_SELECT = {
  id: true,
  type: true,
  counterparty: true,
  initialAmount: true,
  contractedOn: true,
  dueOn: true,
  description: true,
  voidedAt: true,
  voidReason: true,
  writtenOffAt: true,
  writeOffReason: true,
  createdAt: true,
  driver: { select: { name: true } },
  repayments: { select: { amount: true, date: true, createdAt: true, voidedAt: true } },
} satisfies Prisma.DebtSelect;

type DebtRow = Prisma.DebtGetPayload<{ select: typeof DEBT_SELECT }>;

/**
 * The debts of a period, as they stood at its end.
 *
 * A debt belongs to the period if it was opened in it, or if it was still owed
 * when the period began: a supplier balance opened in March and repaid in June
 * is part of June's books. Repaid and outstanding are counted to the last day
 * of the period, with a repayment or a void that came later treated as not yet
 * having happened — so the same export, run again next year, gives the same
 * figures.
 *
 * "Came later" is judged by when a record was written, not only by the day it
 * carries. A repayment voided in October and typed again, dated June, did not
 * exist at the end of June: counting it beside the original it replaced would
 * show June's debt settled while half of it was still owed.
 *
 * Debts are read by the day they were contracted, from the beginning: which of
 * the older ones were still owed is only known once their repayments are.
 *
 * An advance written off by the end of the period is owed by nobody: nothing
 * outstanding, not settled either, and the day and reason of the write-off
 * beside the void's. One written off before the period began is not in it.
 */
export const debts = csvDataset<DebtRow>({
  columns: [
    "contracted_on",
    "type",
    "counterparty",
    "driver",
    "initial_amount_minor_units",
    "initial_amount",
    "currency",
    "as_of",
    "repaid_minor_units",
    "outstanding_minor_units",
    "due_on",
    "description",
    "settled",
    "voided_on",
    "void_reason",
    "written_off_on",
    "write_off_reason",
    "recorded_at",
    "debt_id",
  ],
  page: ({ to }, last, take) =>
    prisma.debt.findMany({
      where: {
        contractedOn: { lte: businessDayToDate(to) },
        ...(last ? afterRecorded("contractedOn", last) : {}),
      },
      select: DEBT_SELECT,
      orderBy: [{ contractedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  row: (debt, { terms, range: { from, to } }) => {
    const dayBefore = addDays(from, -1);
    const zone = terms.timeZone;
    const repaidBy = (day: BusinessDay) =>
      debt.repayments
        .filter(
          (repayment) =>
            dateToBusinessDay(repayment.date) <= day && stoodAtEndOf(repayment, day, zone),
        )
        .reduce((total, repayment) => total + repayment.amount, 0);

    // A debt written after the period ended was not in its books.
    if (!happenedBy(debt.createdAt, to, zone)) return null;

    const openedInPeriod = dateToBusinessDay(debt.contractedOn) >= from;
    const owedWhenPeriodBegan =
      !happenedBy(debt.voidedAt, dayBefore, zone) &&
      !happenedBy(debt.writtenOffAt, dayBefore, zone) &&
      debt.initialAmount > repaidBy(dayBefore);
    if (!openedInPeriod && !owedWhenPeriodBegan) return null;

    const voided = happenedBy(debt.voidedAt, to, zone);
    // Written off by the end of the period: owed by nobody from then on.
    const writtenOff = happenedBy(debt.writtenOffAt, to, zone);
    const repaid = repaidBy(to);
    const outstanding = voided || writtenOff ? 0 : Math.max(0, debt.initialAmount - repaid);
    return [
      dateToBusinessDay(debt.contractedOn),
      debt.type,
      debt.counterparty,
      debt.driver?.name ?? "",
      debt.initialAmount,
      toMajorString(debt.initialAmount, terms.currency),
      terms.currency.code,
      to,
      repaid,
      outstanding,
      debt.dueOn ? dateToBusinessDay(debt.dueOn) : "",
      debt.description,
      outstanding === 0 && !voided && !writtenOff ? "yes" : "no",
      voided ? dayOf(debt.voidedAt, terms) : "",
      voided ? debt.voidReason : "",
      writtenOff ? dayOf(debt.writtenOffAt, terms) : "",
      writtenOff ? debt.writeOffReason : "",
      debt.createdAt.toISOString(),
      debt.id,
    ];
  },
});
