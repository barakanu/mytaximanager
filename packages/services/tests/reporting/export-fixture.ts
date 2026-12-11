import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { recordContribution, voidContribution } from "../../src/documents/contributions";
import { createDebt, voidDebt } from "../../src/documents/debts";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { recordPayout, voidPayout } from "../../src/documents/payouts";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { recordMotorcycleSale, voidMotorcycleSale } from "../../src/documents/sales";
import { endAssignment } from "../../src/fleet/assignments";
import { upsertDriver } from "../../src/fleet/drivers";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { closePeriod } from "../../src/ledger/closing";
import { recordAdjustment, recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import type { Actor } from "../../src/shared/actor";
import { createManager, createPartner, createUser, db, mutationId } from "../support/helpers";
import { at, namingRows } from "./named-writes";

/**
 * A fixed set of books, for reading an export back byte for byte.
 *
 * Written through the services, as the application writes them, each at the
 * instant it happened: the clock is frozen there for the write, so a record,
 * its lines and its audit share one `createdAt`, and a void is dated by the
 * instant it was made. A new rule about the shape of a line or a record is
 * the services' to keep, and this fixture follows without an edit.
 *
 * The rows are chosen to make paging hard. Several records of each kind share
 * their day and their `createdAt` to the millisecond, so only the identifier
 * orders them, and each tie is written in an order other than its
 * identifiers'. There are voids with their reversals, a correction made on a
 * later day, rows either side of the period, free text that has to be quoted,
 * a description a spreadsheet would evaluate, a transfer in a foreign
 * currency, a movement about a closed day, and debts that belong to the period
 * only because they were still owed when it began.
 *
 * Every identifier is named here rather than minted, so the files exported
 * from it are the same on every run and can be compared with a copy kept
 * beside the test (`named-writes.ts`). Three records are written by hand, as an
 * older release wrote them and the services no longer will (the legacy rows at
 * the end).
 */

export const FIXTURE_FROM = toBusinessDay("2026-06-01");
export const FIXTURE_TO = toBusinessDay("2026-06-30");

const day = toBusinessDay;

/** The same row gets the same identifier on every run. */
function fixedId(table: number, row: number): string {
  const tablePart = table.toString(16).padStart(8, "0");
  return `${tablePart}-0000-7000-8000-${row.toString(16).padStart(12, "0")}`;
}

const revenue = (row: number) => fixedId(0x04, row);
const expense = (row: number) => fixedId(0x05, row);
const contribution = (row: number) => fixedId(0x06, row);
const debt = (row: number) => fixedId(0x07, row);
const repayment = (row: number) => fixedId(0x08, row);
const line = (row: number) => fixedId(0x09, row);
const group = (row: number) => fixedId(0x0a, row);
const sale = (row: number) => fixedId(0x0d, row);
const payout = (row: number) => fixedId(0x0e, row);

// ------------------------------------------------------------------ The books

export async function seedExportFixture(): Promise<void> {
  const manager = await createManager();
  const partner = await createPartner();
  const secondPartner = await createUser({
    role: "PARTNER",
    email: "second-partner@test.local",
    name: "Second partner",
  });

  await namingRows(() => seedBooks({ manager, partner, secondPartner }));
}

interface People {
  readonly manager: Actor;
  readonly partner: Actor;
  readonly secondPartner: Actor;
}

async function seedBooks(people: People): Promise<void> {
  const { manager, partner, secondPartner } = people;
  const by = manager.id;

  const riding = { status: "ACTIVE" as const, leftServiceOn: null };
  const sold = { status: "SOLD" as const, leftServiceOn: day("2026-06-01") };
  const motorcycleFacts = {
    make: "Test",
    model: null,
    plate: null,
    acquiredOn: day("2026-01-01"),
    enteredServiceOn: day("2026-01-05"),
    purchasePrice: 500_000,
    dailyTarget: 6_000,
    maintenanceShare: 1_000,
    notes: null,
  };
  const motorcycle = new Map<number, string>();
  const addMotorcycle = async (number: number, dates: typeof riding | typeof sold) => {
    const { id } = await upsertMotorcycle(
      { ...motorcycleFacts, ...dates, number },
      manager,
      day("2026-06-01"),
    );
    motorcycle.set(number, id);
  };
  const motorcycleId = (number: number) => motorcycle.get(number)!;

  // The fleet on the road since January, and a rider on each of the first two.
  await at("2026-01-05T08:00:00Z", {}, async () => {
    for (const number of [1, 2, 3]) await addMotorcycle(number, riding);
  });
  const driverFacts = {
    phone: null,
    hasLicence: true,
    status: "ACTIVE" as const,
    joinedOn: day("2026-01-01"),
    leftOn: null,
    notes: null,
  };
  const { id: testDriver } = await at("2026-01-05T08:00:00Z", {}, () =>
    upsertDriver(
      { ...driverFacts, name: "Test driver", motorcycleId: motorcycleId(1) },
      manager,
      day("2026-01-05"),
    ),
  );
  await at("2026-01-05T08:00:00Z", {}, () =>
    upsertDriver(
      { ...driverFacts, name: "Second driver", motorcycleId: motorcycleId(2) },
      manager,
      day("2026-01-05"),
    ),
  );

  // --------------------------------------------------------- Before the period
  await seedLegacyAdvance(by);
  // Opened and settled before the period: out of it.
  await at("2026-05-01T10:00:00Z", { document: debt(2) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Parts supplier",
        initialAmount: 80_000,
        contractedOn: day("2026-05-01"),
      },
      manager,
    ),
  );
  // Opened before the period and still owed when it began: in it.
  await at("2026-05-10T10:00:00Z", { document: debt(1) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Motorcycle dealer",
        initialAmount: 500_000,
        contractedOn: day("2026-05-10"),
        dueOn: day("2026-08-01"),
        description: "Moto 4 balance",
      },
      manager,
    ),
  );
  await at("2026-05-15T10:00:00Z", { document: repayment(3), lines: { CASH: line(0x43) } }, () =>
    recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt(2),
        date: day("2026-05-15"),
        amount: 80_000,
        account: "CASH",
      },
      manager,
    ),
  );
  // Voided after the period ended: still owed as the period stood.
  await at("2026-05-20T09:00:00Z", { document: debt(6) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Frame welder",
        initialAmount: 60_000,
        contractedOn: day("2026-05-20"),
      },
      manager,
    ),
  );
  await at("2026-05-20T10:00:00Z", { document: repayment(1), lines: { CASH: line(0x41) } }, () =>
    recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt(1),
        date: day("2026-05-20"),
        amount: 100_000,
        account: "CASH",
      },
      manager,
    ),
  );
  await at("2026-05-31T09:00:00Z", { document: expense(6), lines: { CASH: line(0x26) } }, () =>
    recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-05-31"),
        category: "FUEL",
        amount: 1_000,
        account: "CASH",
        description: "Fuel before the period",
      },
      manager,
    ),
  );

  // ----------------------------------------------------------------- June 1
  // Four motorcycles leave the fleet on the first, to be sold in June.
  await at("2026-06-01T05:00:00Z", {}, async () => {
    for (const number of [4, 5, 6, 7]) await addMotorcycle(number, sold);
  });
  // May is closed, so a movement about its last day is posted on June 1.
  await at("2026-06-01T05:30:00Z", {}, () => closePeriod(day("2026-05-31"), manager));
  await at("2026-06-01T06:00:00Z", { lines: { CASH: line(0x56) } }, () =>
    recordAdjustment(
      {
        clientMutationId: group(4),
        date: day("2026-05-31"),
        account: "CASH",
        direction: "OUT",
        amount: 250,
        reason: "Coins short",
      },
      manager,
    ),
  );

  // Three contributions in one instant, written in an order that is not
  // their identifiers'; the first is voided that evening.
  await at("2026-06-01T07:00:00Z", { document: contribution(3), lines: { CASH: line(0x33) } }, () =>
    recordContribution(
      {
        clientMutationId: mutationId(),
        date: FIXTURE_FROM,
        partnerId: partner.id,
        amount: 20_000,
        reference: "REF-C",
      },
      partner,
    ),
  );
  await at("2026-06-01T07:00:00Z", { document: contribution(2), lines: { CASH: line(0x34) } }, () =>
    recordContribution(
      {
        clientMutationId: mutationId(),
        date: FIXTURE_FROM,
        partnerId: partner.id,
        amount: 100_000,
        reference: "REF-A",
        purpose: "Moto 3",
      },
      manager,
    ),
  );
  // Sent in euros: the foreign debit is kept beside the francs that arrived.
  await at("2026-06-01T07:00:00Z", { document: contribution(1), lines: { CASH: line(0x32) } }, () =>
    recordContribution(
      {
        clientMutationId: mutationId(),
        date: FIXTURE_FROM,
        partnerId: secondPartner.id,
        amount: 50_000,
        foreignAmount: 7_700,
        foreignFees: 300,
      },
      secondPartner,
    ),
  );

  // Three debts in one instant: one entered twice and voided the next day, a
  // driver's advance that leaves the cash box, and a supplier balance.
  await at("2026-06-01T11:00:00Z", { document: debt(5) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Tyre shop",
        initialAmount: 45_000,
        contractedOn: FIXTURE_FROM,
        description: "entered twice",
      },
      manager,
    ),
  );
  await at("2026-06-01T11:00:00Z", { document: debt(3), lines: { CASH: line(0x46) } }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "DRIVER_LOAN",
        driverId: testDriver,
        initialAmount: 30_000,
        contractedOn: FIXTURE_FROM,
        description: "Licence",
        account: "CASH",
      },
      manager,
    ),
  );
  await at("2026-06-01T11:00:00Z", { document: debt(4) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Tyre shop",
        initialAmount: 45_000,
        contractedOn: FIXTURE_FROM,
      },
      manager,
    ),
  );
  await seedLegacyExpense();

  // Takings entered twice for motorcycle 1: the first is voided the next
  // morning and the right amount typed again a minute later, still dated the
  // first — two rows for one motorcycle and day, told apart by their ids.
  await at(
    "2026-06-01T17:00:00Z",
    { document: revenue(3), lines: { CASH: line(0x12), MAINTENANCE_FUND: line(0x11) } },
    () =>
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycleId(1),
          date: FIXTURE_FROM,
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
  );
  await at(
    "2026-06-01T18:00:00Z",
    { document: revenue(1), lines: { CASH: line(0x02), MAINTENANCE_FUND: line(0x01) } },
    () =>
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycleId(2),
          date: FIXTURE_FROM,
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
  );
  await at("2026-06-01T20:00:00Z", { lines: { CASH: line(0x31) } }, () =>
    voidContribution(contribution(3), "duplicate transfer", manager),
  );

  // ----------------------------------------------------------------- June 2
  await at(
    "2026-06-02T07:30:00Z",
    { lines: { CASH: line(0x14), MAINTENANCE_FUND: line(0x13) } },
    () => voidRevenue(revenue(3), "counted twice", manager),
  );
  await at("2026-06-02T07:31:00Z", { document: revenue(2), lines: { CASH: line(0x03) } }, () =>
    recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycleId(1),
        date: FIXTURE_FROM,
        amount: 4_000,
        type: "PARTIAL",
        reason: "RAIN",
      },
      manager,
    ),
  );
  // A millisecond before the three below.
  await at("2026-06-02T08:59:59.999Z", { document: expense(5), lines: { CASH: line(0x25) } }, () =>
    recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-06-02"),
        category: "ADMINISTRATIVE",
        amount: 25_000,
        account: "CASH",
        description: "Road tax",
      },
      manager,
    ),
  );
  // Three expenses in one instant, the middle one of them voided the next day.
  await at(
    "2026-06-02T09:00:00Z",
    { document: expense(2), lines: { MAINTENANCE_FUND: line(0x22) } },
    () =>
      recordExpense(
        {
          clientMutationId: mutationId(),
          date: day("2026-06-02"),
          category: "PARTS",
          amount: 7_000,
          account: "MAINTENANCE_FUND",
          motorcycleId: motorcycleId(2),
          description: "=1+1 brake pads",
        },
        manager,
      ),
  );
  await at("2026-06-02T09:00:00Z", { document: expense(3), lines: { CASH: line(0x23) } }, () =>
    recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-06-02"),
        category: "REPAIR",
        amount: 12_500,
        account: "CASH",
        motorcycleId: motorcycleId(1),
        description: 'Chain, "urgent"\nand labour',
        supplier: "Roadside garage",
      },
      manager,
    ),
  );
  await at("2026-06-02T09:00:00Z", { document: expense(1), lines: { CASH: line(0x21) } }, () =>
    recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-06-02"),
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    ),
  );
  await at("2026-06-02T12:00:00Z", {}, () => voidDebt(debt(5), "entered twice", manager));

  // Three repayments in one instant: one from the wrong account, voided an
  // hour later; part of the dealer's balance; the driver's advance collected.
  await at(
    "2026-06-02T14:00:00Z",
    { document: repayment(5), lines: { MAINTENANCE_FUND: line(0x45) } },
    () =>
      recordRepayment(
        {
          clientMutationId: mutationId(),
          debtId: debt(1),
          date: day("2026-06-02"),
          amount: 20_000,
          account: "MAINTENANCE_FUND",
        },
        manager,
      ),
  );
  await at("2026-06-02T14:00:00Z", { document: repayment(6), lines: { CASH: line(0x47) } }, () =>
    recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt(1),
        date: day("2026-06-02"),
        amount: 50_000,
        account: "CASH",
        note: "partial",
      },
      manager,
    ),
  );
  await at("2026-06-02T14:00:00Z", { document: repayment(4), lines: { CASH: line(0x42) } }, () =>
    recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt(3),
        date: day("2026-06-02"),
        amount: 30_000,
        account: "CASH",
      },
      manager,
    ),
  );
  await at("2026-06-02T15:00:00Z", { lines: { MAINTENANCE_FUND: line(0x44) } }, () =>
    voidRepayment(repayment(5), "wrong debt", manager),
  );

  // Three sales in one instant; the first, to the wrong buyer, voided that
  // evening and made again three days later.
  await at("2026-06-02T16:00:00Z", { document: sale(3), lines: { CASH: line(0x73) } }, () =>
    recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycleId(7),
        date: day("2026-06-02"),
        amount: 250_000,
        account: "CASH",
        note: 'price agreed, "cash"',
      },
      manager,
    ),
  );
  for (const [number, id, amount, cash] of [
    [5, sale(2), 300_000, line(0x74)],
    [4, sale(1), 280_000, line(0x75)],
  ] as const) {
    await at("2026-06-02T16:00:00Z", { document: id, lines: { CASH: cash } }, () =>
      recordMotorcycleSale(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycleId(number),
          date: day("2026-06-02"),
          amount,
          account: "CASH",
        },
        manager,
      ),
    );
  }
  // A transfer made on the wrong day, voided the next morning.
  await at(
    "2026-06-02T17:00:00Z",
    { lines: { CASH: line(0x52), MAINTENANCE_FUND: line(0x51) } },
    () =>
      recordTransfer(
        {
          clientMutationId: group(2),
          date: day("2026-06-02"),
          amount: 2_000,
          from: "MAINTENANCE_FUND",
          to: "CASH",
          label: "Top up cash",
        },
        manager,
      ),
  );
  // A day with nothing in, and why: no line moves.
  await at("2026-06-02T19:00:00Z", { document: revenue(4) }, () =>
    recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycleId(3),
        date: day("2026-06-02"),
        amount: 0,
        type: "NONE",
        reason: "BREAKDOWN",
        note: 'Rear tyre, "flat"\nback tomorrow',
      },
      manager,
    ),
  );
  await at("2026-06-02T20:00:00Z", { lines: { CASH: line(0x71) } }, () =>
    voidMotorcycleSale(sale(3), "wrong buyer", manager),
  );

  // ----------------------------------------------------------------- June 3
  // Three payouts in one instant — the fleet's first of June 3, still June 2
  // in UTC — the first of them paid twice and voided.
  for (const [id, partnerId, amount, reference, cash] of [
    [payout(3), partner.id, 40_000, "PAY-C", line(0x83)],
    [payout(2), partner.id, 60_000, "PAY-A", line(0x84)],
    [payout(1), secondPartner.id, 30_000, null, line(0x85)],
  ] as const) {
    await at("2026-06-02T23:00:00Z", { document: id, lines: { CASH: cash } }, () =>
      recordPayout(
        {
          clientMutationId: mutationId(),
          partnerId,
          date: day("2026-06-03"),
          amount,
          account: "CASH",
          reference,
        },
        manager,
      ),
    );
  }
  await at("2026-06-03T07:00:00Z", { document: contribution(4), lines: { CASH: line(0x35) } }, () =>
    recordContribution(
      {
        clientMutationId: mutationId(),
        date: day("2026-06-03"),
        partnerId: partner.id,
        amount: 30_000,
        purpose: "Spare parts, tyres",
      },
      partner,
    ),
  );
  await at("2026-06-03T08:00:00Z", { document: repayment(7), lines: { CASH: line(0x48) } }, () =>
    recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt(1),
        date: day("2026-06-03"),
        amount: 10_000,
        account: "CASH",
      },
      manager,
    ),
  );
  await at(
    "2026-06-03T09:00:00Z",
    { lines: { CASH: line(0x58), MAINTENANCE_FUND: line(0x57) } },
    () => voidLedgerGroup(group(2), "wrong day", manager),
  );
  await at("2026-06-03T10:00:00Z", { lines: { MAINTENANCE_FUND: line(0x27) } }, () =>
    voidExpense(expense(2), "wrong account", manager),
  );
  // A transfer and an adjustment in one instant, their lines' identifiers
  // interleaved.
  await at(
    "2026-06-03T16:00:00Z",
    { lines: { CASH: line(0x55), MAINTENANCE_FUND: line(0x53) } },
    () =>
      recordTransfer(
        {
          clientMutationId: group(1),
          date: day("2026-06-03"),
          amount: 1_500,
          from: "MAINTENANCE_FUND",
          to: "CASH",
          label: "Round the till",
        },
        manager,
      ),
  );
  await at("2026-06-03T16:00:00Z", { lines: { CASH: line(0x54) } }, () =>
    recordAdjustment(
      {
        clientMutationId: group(3),
        date: day("2026-06-03"),
        account: "CASH",
        direction: "IN",
        amount: 500,
        reason: "Till count, evening",
      },
      manager,
    ),
  );
  // Motorcycle 1 has no rider from June 3: its takings that day name nobody.
  const [ride] = await db.assignment.findMany({ where: { driverId: testDriver } });
  await at("2026-06-03T17:00:00Z", {}, () =>
    endAssignment(
      { id: ride!.id, endsOn: day("2026-06-02"), reason: "handed the motorcycle back" },
      manager,
      day("2026-06-03"),
    ),
  );
  await seedLegacyTakings(motorcycleId(1));
  await at("2026-06-03T20:00:00Z", { lines: { CASH: line(0x81) } }, () =>
    voidPayout(payout(3), "paid twice", manager),
  );

  // ------------------------------------------------------ Later in the period
  for (const [instant, number, id, amount, cash] of [
    ["2026-06-04T10:00:00Z", 6, sale(4), 310_000, line(0x76)],
    ["2026-06-05T10:00:00Z", 7, sale(5), 240_000, line(0x77)],
  ] as const) {
    await at(instant, { document: id, lines: { CASH: cash } }, () =>
      recordMotorcycleSale(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycleId(number),
          date: day(instant.slice(0, 10)),
          amount,
          account: "CASH",
        },
        manager,
      ),
    );
  }
  for (const [instant, id, partnerId, amount, cash] of [
    ["2026-06-06T10:00:00Z", payout(4), partner.id, 20_000, line(0x86)],
    ["2026-06-07T10:00:00Z", payout(5), secondPartner.id, 10_000, line(0x87)],
  ] as const) {
    await at(instant, { document: id, lines: { CASH: cash } }, () =>
      recordPayout(
        {
          clientMutationId: mutationId(),
          partnerId,
          date: day(instant.slice(0, 10)),
          amount,
          account: "CASH",
        },
        manager,
      ),
    );
  }

  // ------------------------------------------------------ After the period
  await at(
    "2026-07-01T18:00:00Z",
    { document: revenue(6), lines: { CASH: line(0x05), MAINTENANCE_FUND: line(0x06) } },
    () =>
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycleId(1),
          date: day("2026-07-01"),
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
  );
  await at("2026-07-02T09:00:00Z", {}, () => voidDebt(debt(6), "never delivered", manager));
  // Opened after the period: out of it.
  await at("2026-07-05T10:00:00Z", { document: debt(7) }, () =>
    createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Motorcycle dealer",
        initialAmount: 400_000,
        contractedOn: day("2026-07-05"),
      },
      manager,
    ),
  );
}

// -------------------------------------------------------------- Legacy rows

/**
 * Records an older release wrote and the services now refuse, written as it
 * wrote them: a record and its line, in one transaction. Books carried across
 * from it hold such rows, and an export must still read them — an author
 * nobody was named as, an advance naming only who it was for.
 */

/** An advance recorded before its driver had a record, never paid back. */
async function seedLegacyAdvance(createdById: string): Promise<void> {
  const createdAt = new Date("2026-04-01T10:00:00Z");
  const date = businessDayToDate(day("2026-04-01"));
  await db.$transaction(async (tx) => {
    await tx.debt.create({
      data: {
        id: debt(8),
        type: "DRIVER_LOAN",
        counterparty: "Former driver",
        initialAmount: 10_000,
        contractedOn: date,
        clientMutationId: mutationId(),
        createdById,
        createdAt,
      },
    });
    await tx.ledgerEntry.create({
      data: {
        id: line(0x49),
        account: "CASH",
        amount: -10_000,
        date,
        kind: "LOAN",
        debtId: debt(8),
        createdById,
        createdAt,
      },
    });
  });
}

/** A parking fee written before the books named who recorded what. */
async function seedLegacyExpense(): Promise<void> {
  const createdAt = new Date("2026-06-01T12:00:00Z");
  const date = businessDayToDate(FIXTURE_FROM);
  await db.$transaction(async (tx) => {
    await tx.expense.create({
      data: {
        id: expense(4),
        date,
        category: "OTHER",
        amount: 1_500,
        account: "CASH",
        description: "Parking",
        clientMutationId: mutationId(),
        createdAt,
      },
    });
    await tx.ledgerEntry.create({
      data: {
        id: line(0x24),
        account: "CASH",
        amount: -1_500,
        date,
        kind: "EXPENSE",
        expenseId: expense(4),
        createdAt,
      },
    });
  });
}

/** Half a day's takings written, by nobody named, on a day nobody rode. */
async function seedLegacyTakings(motorcycleId: string): Promise<void> {
  const createdAt = new Date("2026-06-03T18:00:00Z");
  const date = businessDayToDate(day("2026-06-03"));
  await db.$transaction(async (tx) => {
    await tx.revenue.create({
      data: {
        id: revenue(5),
        date,
        motorcycleId,
        amount: 3_000,
        type: "HALF_DAY",
        reason: "DRIVER_ABSENT",
        target: 6_000,
        cashShare: 3_000,
        maintenanceShare: 0,
        clientMutationId: mutationId(),
        createdAt,
      },
    });
    await tx.ledgerEntry.create({
      data: {
        id: line(0x04),
        account: "CASH",
        amount: 3_000,
        date,
        kind: "REVENUE",
        revenueId: revenue(5),
        createdAt,
      },
    });
  });
}
