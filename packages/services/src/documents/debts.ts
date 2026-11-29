import { type Prisma, prisma } from "@mtm/database";
import {
  type OperatingTerms,
  businessDayToDate,
  draftLoanEntry,
  dueDateBreaches,
  loanCashFlow,
} from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { type DebtInput, debtInputSchema } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason } from "../audit/events";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { snapshotDay } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { assertDriverStillThere, assertNotWrittenOff } from "./advances";
import { type DebtRecord, getDebt, getDebtAccount } from "./debt-balances";
import {
  type Lineage,
  type Succession,
  type VoidRules,
  correctionOf,
  documentSnapshot,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidDocument,
} from "./lineage";

export { restoreDebtDetails, updateDebtDetails } from "./debt-details";

/**
 * Debts owed to suppliers, money borrowed, and advances granted to drivers:
 * opening one, correcting it, and voiding it. The due date and wording of a
 * live debt are completed after the money is recorded.
 *
 * The three types move cash differently:
 *
 *   — SUPPLIER: opening records a liability only; repayment pays cash out.
 *   — CASH_LOAN: opening posts a LOAN entry (cash in); repayment pays cash
 *     out. Outstanding borrowings are liabilities, like a supplier bill.
 *   — DRIVER_LOAN: opening posts a LOAN entry (cash out); collecting posts a
 *     repayment that brings cash back in. Outstanding advances are receivables.
 *
 * What is still owed is read, never stored (`debt-balances.ts`); repayments
 * are documents of their own (`repayments.ts`).
 */

export interface CreateDebtResult {
  readonly debt: DebtRecord;
  readonly alreadyRecorded: boolean;
}

/**
 * Who a debt is with, as stored.
 *
 * A supplier balance names its supplier. A driver advance names its driver by
 * id and nothing else: a second copy of the name, typed into the counterparty,
 * would outlive the driver's anonymisation. A device still sending the name
 * with an advance — queued under an older release — has it dropped here.
 */
function storedCounterparty(input: DebtInput): string | null {
  return input.type === "DRIVER_LOAN" || input.type === "DRIVER_ARREARS"
    ? null
    : (input.counterparty ?? null);
}

function storedDriverId(input: DebtInput): string | null {
  return input.type === "CASH_LOAN" ? null : (input.driverId ?? null);
}

/**
 * A shortfall is voided, corrected and restored from the day's takings.
 *
 * Restored on its own it would be owed for no day, and the database refuses
 * a shortfall no revenue names. Said here, the history names the day.
 */
async function assertNotDayArrears(
  client: Prisma.TransactionClient,
  debt: Prisma.DebtWhereInput,
): Promise<void> {
  const day = await client.revenue.findFirst({
    where: { arrearsDebt: debt },
    select: { id: true },
  });
  if (!day) return;
  throw conflict(
    "debt.arrearsWithTheDay",
    "This shortfall belongs to a day's takings; correct or void that day",
  );
}

/** The unpaid half of a cost on credit is voided, corrected and restored from the expense. */
async function assertNotCostOnCredit(
  client: Prisma.TransactionClient,
  debt: Prisma.DebtWhereInput,
): Promise<void> {
  const cost = await client.expense.findFirst({ where: { debt }, select: { id: true } });
  if (!cost) return;
  throw conflict("expense.voidFromExpense", "This debt is the unpaid half of an expense");
}

/**
 * A debt is not voided while a repayment on it still stands: the ledger would
 * keep money movements with no live debt to hang them on. The one rule, for a
 * debt voided from its own page and for the supplier debt a cost on credit
 * takes with it (`expense-credit.ts`).
 */
export async function assertNoLiveRepayments(
  tx: Prisma.TransactionClient,
  debtId: string,
): Promise<void> {
  const live = await tx.repayment.count({ where: { debtId, voidedAt: null } });
  if (live > 0) {
    throw conflict("debt.hasLiveRepayments", "Void live repayments before voiding the debt");
  }
}

/**
 * How a debt is voided or corrected: never from here when it is the unpaid
 * half of a cost on credit, never while a repayment on it still stands, nor
 * while it is written off (`assertNotWrittenOff`).
 */
function debtVoid(id: string): VoidRules {
  return {
    judge: async (tx) => {
      await assertNotCostOnCredit(tx, { id });
      await assertNotDayArrears(tx, { id });
      await assertNoLiveRepayments(tx, id);
      await assertNotWrittenOff(tx, id);
    },
  };
}

/**
 * The one body that writes a debt, for a first entry, a correction and a
 * revert alike: a supplier balance moves no cash; a driver advance pays out of
 * the account it names. The trail records the debt's creation, or the
 * correction or revert that brought it about.
 */
export async function writeDebt(
  tx: Prisma.TransactionClient,
  input: DebtInput,
  actor: Actor,
  lineage?: Lineage,
): Promise<string> {
  const cashFlow = loanCashFlow(input.type);
  if (input.type === "DRIVER_LOAN" && (!input.account || !input.driverId)) {
    throw invalidInput("debt.driverRequired", "A driver advance needs a driver and an account");
  }
  if (input.type === "DRIVER_ARREARS" && !input.driverId) {
    throw invalidInput("debt.arrearsNeedDriver", "A shortfall names the driver who owes it");
  }
  if (input.type === "CASH_LOAN" && !input.account) {
    throw invalidInput(
      "common.requiredField",
      "A cash loan names the account the money arrived in",
    );
  }
  // No constraint holds this rule: a caller that did not come through the
  // schema — the debt a cost on credit opens — is refused here.
  const [late] = dueDateBreaches(input);
  if (late) throw invalidInput(late.messageKey, late.message, late.params);
  if (input.type === "DRIVER_LOAN" || input.type === "DRIVER_ARREARS") {
    await assertDriverStillThere(tx, input);
  }
  const created = await tx.debt.create({
    data: {
      type: input.type,
      counterparty: storedCounterparty(input),
      driverId: storedDriverId(input),
      initialAmount: input.initialAmount,
      contractedOn: businessDayToDate(input.contractedOn),
      dueOn: input.dueOn ? businessDayToDate(input.dueOn) : null,
      description: input.description ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: { id: true },
  });

  if (cashFlow && input.account) {
    await postLedgerLines(
      tx,
      [
        draftLoanEntry({
          debtId: created.id,
          date: input.contractedOn,
          amount: input.initialAmount,
          account: input.account,
          cashFlow,
        }),
      ],
      actor.id,
    );
  }

  if (lineage) {
    await recordSuccession(tx, "debt", created.id, actor.id, lineage);
  } else {
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "CREATE",
      entityType: "Debt",
      entityId: created.id,
      after: await documentSnapshot(tx, "debt", created.id),
    });
  }
  return created.id;
}

/**
 * A debt write, once however often it arrives. Both kinds are field writes: a
 * supplier balance moves no cash on the day, but a second copy of it is a
 * second liability on the capital screen all the same. One mutation id, one
 * debt: the same kind, party, amount, day — for an advance or a cash loan,
 * the account the money moved — and, for a successor, the same place in its
 * lineage.
 */
async function debtOnce(
  input: DebtInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<string>,
): Promise<CreateDebtResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.debt.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: {
          id: true,
          type: true,
          counterparty: true,
          driverId: true,
          initialAmount: true,
          contractedOn: true,
          lineageId: true,
          correctsId: true,
          // An advance's account lives only on the line that paid it out.
          ledgerEntries: { where: { kind: "LOAN" }, select: { account: true }, take: 1 },
        },
      }),
    storedFacts: (stored) => ({
      type: stored.type,
      counterparty: stored.counterparty,
      driverId: stored.driverId,
      initialAmount: stored.initialAmount,
      contractedOn: stored.contractedOn,
      account: stored.ledgerEntries[0]?.account ?? null,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      type: input.type,
      counterparty: storedCounterparty(input),
      driverId: storedDriverId(input),
      initialAmount: input.initialAmount,
      contractedOn: input.contractedOn,
      account: loanCashFlow(input.type) ? (input.account ?? null) : null,
      ...succession,
    },
    day: input.contractedOn,
    replay: (stored) => getDebt(stored.id),
    write: async (terms) => getDebt(await prisma.$transaction((tx) => write(tx, terms))),
  });
  return { debt: result, alreadyRecorded };
}

/** Opens a supplier balance, records a cash loan, or grants a driver advance. */
export async function createDebt(input: DebtInput, actor: Actor): Promise<CreateDebtResult> {
  await assertFleetManager(actor);
  if (input.type === "DRIVER_ARREARS") {
    throw invalidInput(
      "debt.arrearsWithTheDay",
      "A shortfall is opened with the day's takings, not on its own",
    );
  }
  return debtOnce(input, {}, (tx) => writeDebt(tx, input, actor));
}

/**
 * Voids a debt that was opened in error.
 *
 * Live repayments must be voided first — otherwise the ledger would keep money
 * movements without a live debt to hang them on. A driver advance or a cash
 * loan also reverses the line that moved cash; a supplier balance posted
 * none, and reverses nothing. The debt row is locked, so a collection cannot
 * land between the check and the void.
 */
export async function voidDebt(debtId: string, reason: string, actor: Actor): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({
    ...debtVoid(debtId),
    document: "debt",
    id: debtId,
    reason,
    actorId: actor.id,
  });
}

/**
 * Replaces a live debt with corrected facts under the same lineage.
 *
 * Live repayments must be voided first — the same rule as voiding the debt —
 * because a successor cannot inherit another debt's collection history.
 */
export async function correctDebt(
  debtId: string,
  input: DebtInput,
  reason: string,
  actor: Actor,
): Promise<CreateDebtResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return debtOnce(input, { correctsId: debtId }, async (tx, terms) => {
    const lineage = await correctionOf(tx, {
      ...debtVoid(debtId),
      document: "debt",
      id: debtId,
      reason: changeReason,
      actorId: actor.id,
      terms,
    });
    return writeDebt(tx, input, actor, lineage);
  });
}

/**
 * Writes a debt of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. An advance's account is not a column of the debt — it
 * lives on the line that paid the money out — so it is read from the debt the
 * snapshot was taken of. The debt of a cost on credit comes back with its
 * expense, never alone: restored here it would be owed for no cost, or twice.
 */
export async function restoreDebt(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<CreateDebtResult> {
  await assertFleetManager(actor);
  await assertNotCostOnCredit(prisma, { lineageId });
  await assertNotDayArrears(prisma, { lineageId });
  const account = typeof snapshot.id === "string" ? await getDebtAccount(snapshot.id) : null;
  const input = restoredInput(debtInputSchema, {
    clientMutationId,
    type: snapshot.type,
    counterparty: snapshot.counterparty,
    driverId: snapshot.driverId,
    initialAmount: snapshot.initialAmount,
    contractedOn: snapshotDay(snapshot.contractedOn),
    dueOn: snapshotDay(snapshot.dueOn),
    description: snapshot.description,
    ...(account ? { account } : {}),
  });
  return debtOnce(input, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "debt",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: debtVoid,
    });
    return writeDebt(tx, input, actor, lineage);
  });
}
