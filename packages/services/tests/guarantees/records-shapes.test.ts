import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID, type Prisma, isUniqueViolation, violatesConstraint } from "@mtm/database";
import {
  DEFAULT_FLEET_SETTINGS,
  OPERATION,
  Role,
  businessDayToDate,
  toBusinessDay,
} from "@mtm/domain";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment } from "../../src/documents/repayments";
import { expectRefusedBy, refusedBy } from "../support/catalogue";
import {
  asOwner,
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  resetDatabase,
  restoreSeededTerms,
  writtenDebt,
  writtenExpense,
} from "../support/helpers";

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

/**
 * What every record may say: a void's reason, a positive whole amount, the
 * trail's action and role, a written-off advance, a task, the settings row, and
 * the terms that stop changing once the books hold an amount. Refused at the
 * database, with no service in the way.
 */
beforeEach(resetDatabase);

describe("a void says why, on every document that can be voided", () => {
  // Prisma cannot express a CHECK, so this rule was written table by table, by
  // hand — and a rule written that way is the one the next table misses.
  // Revenues, expenses, contributions and repayments carried both halves from
  // 20260910214728; debts, motorcycle sales and payouts arrived later with the
  // author half only, and took a void that explained nothing. So the list is
  // read from the schema rather than kept here: the next voidable document
  // cannot be added without both constraints.
  it("holds every table with a voidedAt column to both halves of the rule", async () => {
    const documents = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'voidedAt'
    `;
    const expected = documents
      .flatMap((row) => [
        `${row.table_name}_void_has_author`,
        `${row.table_name}_void_is_explained`,
      ])
      .sort();
    expect(expected).toEqual(
      expect.arrayContaining([
        "debts_void_is_explained",
        "motorcycle_sales_void_is_explained",
        "payouts_void_is_explained",
      ]),
    );

    const present = await db.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE contype = 'c'
        AND (conname LIKE '%_void_has_author' OR conname LIKE '%_void_is_explained')
      ORDER BY 1
    `;
    expect(present.map((row) => row.conname)).toEqual(expected);
  });

  it("refuses a void with no reason, or one made of spaces", async () => {
    const manager = await createManager(`void-reason-${crypto.randomUUID()}@test.local`);
    const debt = await db.debt.create({
      data: {
        clientMutationId: crypto.randomUUID(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 100_000,
        contractedOn: businessDayToDate(toBusinessDay("2026-09-07")),
      },
    });
    for (const voidReason of [null, "   "]) {
      await expectRefusedBy(
        db.debt.update({
          where: { id: debt.id },
          data: { voidedAt: new Date(), voidedById: manager.id, voidReason },
        }),
        "debts_void_is_explained",
        JSON.stringify(voidReason),
      );
    }
  });
});

describe("every amount is a whole number of minor units, and positive", () => {
  /**
   * The CHECKs nothing reached before: the domain refuses these inputs long
   * before the database sees them, and invariant 1 says the database is the
   * last line — so each one is tried here on the connection the application
   * uses, with no service in the way.
   */
  const DAY = businessDayToDate(toBusinessDay("2026-09-07"));

  it("refuses a zero amount on every money document", async () => {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle({ number: 1 });
    const sold = await createMotorcycle({ number: 2 });
    await db.motorcycle.update({
      where: { id: sold.id },
      data: { status: "SOLD", leftServiceOn: DAY },
    });
    const debt = await writtenDebt();

    const zeroes: readonly (readonly [string, Promise<unknown>])[] = [
      [
        "expenses_amount_positive",
        db.expense.create({
          data: {
            date: DAY,
            category: "FUEL",
            amount: 0,
            account: "CASH",
            description: "Fuel",
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
      [
        "contributions_amount_positive",
        db.contribution.create({
          data: {
            date: DAY,
            partnerId: partner.id,
            amount: 0,
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
      [
        "payouts_amount_positive",
        db.payout.create({
          data: {
            date: DAY,
            partnerId: partner.id,
            amount: 0,
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
      [
        "motorcycle_sales_amount_positive",
        db.motorcycleSale.create({
          data: {
            motorcycleId: sold.id,
            date: DAY,
            amount: 0,
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
      [
        "repayments_amount_positive",
        db.repayment.create({
          data: { debtId: debt.id, date: DAY, amount: 0, clientMutationId: crypto.randomUUID() },
        }),
      ],
      [
        "debts_amount_positive",
        db.debt.create({
          data: {
            type: "SUPPLIER",
            counterparty: "Garage",
            initialAmount: 0,
            contractedOn: DAY,
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
      [
        // A day's takings may be zero — that is what NONE means — but the
        // target they fell short of cannot be.
        "revenues_target_positive",
        db.revenue.create({
          data: {
            date: DAY,
            motorcycleId: motorcycle.id,
            amount: TARGET,
            type: "FULL_DAY",
            target: 0,
            cashShare: TARGET,
            maintenanceShare: 0,
            clientMutationId: crypto.randomUUID(),
          },
        }),
      ],
    ];

    for (const [constraint, write] of zeroes) {
      await expect(write, constraint).rejects.toThrow(new RegExp(constraint));
    }
  });

  it("refuses a ledger line that names two records", async () => {
    const motorcycle = await createMotorcycle();
    const expense = await writtenExpense();
    await expect(
      db.$transaction(async (tx) => {
        const revenue = await tx.revenue.create({
          data: {
            date: DAY,
            motorcycleId: motorcycle.id,
            amount: TARGET,
            type: "FULL_DAY",
            target: TARGET,
            cashShare: TARGET,
            maintenanceShare: 0,
            clientMutationId: crypto.randomUUID(),
          },
        });
        // Tallies with the revenue, so the line's own trigger passes and the
        // CHECK is what refuses it.
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: TARGET,
            date: DAY,
            kind: "REVENUE",
            revenueId: revenue.id,
            expenseId: expense.id,
          },
        });
      }),
    ).rejects.toThrow(/ledger_entries_at_most_one_source/);
  });

  it("keeps no fraction: a money column is an integer, never a float", async () => {
    // Postgres rounds a fractional value into an integer column rather than
    // refusing it, so the guarantee is the column's type: a half unit cannot
    // be stored, whichever way the write arrives. Invariant 2.
    // The tables, not the views an extension may have left in the schema.
    const floats = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT c.relname AS table_name, a.attname AS column_name
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
        AND format_type(a.atttypid, a.atttypmod) IN
          ('double precision', 'real', 'numeric', 'money')
      ORDER BY 1, 2
    `;
    expect(floats).toEqual([]);

    // A fraction written straight at a money column lands as a whole number:
    // the type is the guarantee, and there is nowhere for the half to go.
    const motorcycle = await createMotorcycle();
    await db.$executeRawUnsafe(
      `UPDATE motorcycles SET "purchasePrice" = 500000.5 WHERE id = ${literal(motorcycle.id)}`,
    );
    const stored = await db.motorcycle.findUniqueOrThrow({
      where: { id: motorcycle.id },
      select: { purchasePrice: true },
    });
    expect(Number.isInteger(stored.purchasePrice)).toBe(true);
    expect(stored.purchasePrice).not.toBe(500_000.5);
  });
});

describe("an audit event names an action the application knows", () => {
  // The history screen labels an action and a revert decides by it, both from
  // the domain's AuditAction; a word nobody knows would be neither.
  const event = (action: string) =>
    db.auditEvent.create({
      data: { action, entityType: "Motorcycle", entityId: crypto.randomUUID() },
    });

  it("takes every action of the domain", async () => {
    await expect(event("UPDATE")).resolves.toMatchObject({ action: "UPDATE" });
  });

  it("refuses any other word, blank included, by the constraint's name", async () => {
    for (const action of ["LOGIN", "update", ""]) {
      await expect(event(action), action).rejects.toThrow(/audit_events_action_known/);
    }
  });
});

describe("a role copied onto the trail is a role the application knows", () => {
  // The journal labels the role held at the time from the domain's Role; a
  // word nobody knows would read as no role at all. None stays allowed on an
  // act that was nobody's, and on rows written before the column existed.
  it("takes every role of the domain on an act and on a connection, and none on nobody's act", async () => {
    const manager = await createManager();
    for (const actorRole of Object.values(Role)) {
      await expect(
        db.auditEvent.create({
          data: { action: "VIEW", entityType: "Screen", entityId: "/today", actorRole },
        }),
      ).resolves.toMatchObject({ actorRole });
      await expect(
        db.connectionEvent.create({ data: { userId: manager.id, kind: "SIGN_IN", actorRole } }),
      ).resolves.toMatchObject({ actorRole });
    }
    await expect(
      db.auditEvent.create({
        data: { action: "VIEW", entityType: "Screen", entityId: "/today", actorRole: null },
      }),
    ).resolves.toMatchObject({ actorRole: null });
  });

  it("refuses any other word, by the constraint's name", async () => {
    const manager = await createManager();
    for (const actorRole of ["ADMIN", "manager", ""]) {
      await expect(
        db.auditEvent.create({
          data: { action: "VIEW", entityType: "Screen", entityId: "/today", actorRole },
        }),
        actorRole,
      ).rejects.toThrow(/audit_events_role_known/);
      await expect(
        db.connectionEvent.create({ data: { userId: manager.id, kind: "SIGN_IN", actorRole } }),
        actorRole,
      ).rejects.toThrow(/connection_events_role_known/);
    }
  });
});

describe("the role on the trail is the account's, copied by the database", () => {
  // Read in the insert itself, so no writer pays a round trip for it and none
  // can leave it out; frozen once written, so a later change of role does not
  // rewrite what was done in the old one.
  it("copies the actor's role onto an act, and the account's onto a connection", async () => {
    const partner = await createPartner();
    const act = await db.auditEvent.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        actorId: partner.id,
        action: "VIEW",
        entityType: "Screen",
        entityId: "/today",
      },
    });
    const connection = await db.connectionEvent.create({
      data: { fleetId: LEGACY_FLEET_ID, userId: partner.id, kind: "SIGN_IN" },
    });
    expect(act.actorRole).toBe("PARTNER");
    expect(connection.actorRole).toBe("PARTNER");

    await asOwner(
      `UPDATE memberships SET role = 'MANAGER' WHERE "userId" = ${literal(partner.id)} AND "fleetId" = ${literal(LEGACY_FLEET_ID)}`,
    );
    const later = await db.auditEvent.create({
      data: {
        fleetId: LEGACY_FLEET_ID,
        actorId: partner.id,
        action: "VIEW",
        entityType: "Screen",
        entityId: "/today",
      },
    });
    expect(later.actorRole).toBe("MANAGER");
    expect(
      (await db.auditEvent.findUniqueOrThrow({ where: { id: act.id } })).actorRole,
      "the act done in the old role",
    ).toBe("PARTNER");
    expect(
      (await db.connectionEvent.findUniqueOrThrow({ where: { id: connection.id } })).actorRole,
    ).toBe("PARTNER");
  });

  it("keeps a role the writer names, and gives none to an act with no actor", async () => {
    const manager = await createManager();
    const named = await db.auditEvent.create({
      data: {
        actorId: manager.id,
        actorRole: "MANAGER_PARTNER",
        action: "VIEW",
        entityType: "Screen",
        entityId: "/today",
      },
    });
    expect(named.actorRole).toBe("MANAGER_PARTNER");
    const nobody = await db.auditEvent.create({
      data: { action: "VIEW", entityType: "Screen", entityId: "/today" },
    });
    expect(nobody.actorRole).toBeNull();
  });
});

describe("an advance written off", () => {
  // What was still owed is written off, and does not move afterwards: the
  // database refuses the half-written write-off, the one on the wrong debt,
  // and the repayment that would change what was lost.
  async function advance(amount = 10_000) {
    const manager = await createManager(`write-off-${crypto.randomUUID()}@test.local`);
    const driver = await createDriver();
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: amount,
        contractedOn: toBusinessDay("2026-09-07"),
        account: "CASH",
        clientMutationId: crypto.randomUUID(),
      },
      manager,
    );
    return { debt, manager };
  }
  const writeOff = (id: string, data: Prisma.DebtUpdateInput) =>
    db.debt.update({ where: { id }, data });
  const wholeWriteOff = (managerId: string) => ({
    writtenOffAt: new Date(),
    writtenOffBy: { connect: { id: managerId } },
    writeOffReason: "gone",
  });

  it("refuses one that does not say who, when and why, together", async () => {
    const { debt, manager } = await advance();
    const whole = await refusedBy("debts_write_off_is_whole");
    await expect(writeOff(debt.id, { writtenOffAt: new Date() })).rejects.toThrow(whole);
    await expect(
      writeOff(debt.id, { writeOffReason: "gone", writtenOffBy: { connect: { id: manager.id } } }),
    ).rejects.toThrow(whole);
    await expectRefusedBy(
      writeOff(debt.id, { ...wholeWriteOff(manager.id), writeOffReason: "  " }),
      "debts_write_off_is_explained",
    );
  });

  it("refuses one on a supplier balance, and a void of one written off", async () => {
    const { debt, manager } = await advance();
    const supplier = await writtenDebt();
    await expectRefusedBy(
      writeOff(supplier.id, wholeWriteOff(manager.id)),
      "debts_write_off_is_an_advance",
    );

    await writeOff(debt.id, wholeWriteOff(manager.id));
    await expectRefusedBy(
      writeOff(debt.id, {
        voidedAt: new Date(),
        voidedBy: { connect: { id: manager.id } },
        voidReason: "typed twice",
      }),
      "debts_written_off_is_not_voided",
    );
  });

  it("refuses a debt born written off, and one written off with nothing owed", async () => {
    const { debt, manager } = await advance(5_000);
    await expect(
      db.debt.create({
        data: {
          type: "SUPPLIER",
          counterparty: "Garage",
          initialAmount: 10_000,
          contractedOn: businessDayToDate(toBusinessDay("2026-09-07")),
          clientMutationId: crypto.randomUUID(),
          writtenOffAt: new Date(),
          writtenOffById: manager.id,
          writeOffReason: "gone",
        },
      }),
    ).rejects.toThrow(/never written off from the start/);

    await recordRepayment(
      {
        clientMutationId: crypto.randomUUID(),
        debtId: debt.id,
        date: toBusinessDay("2026-09-07"),
        amount: 5_000,
        account: "CASH",
      },
      manager,
    );
    await expect(writeOff(debt.id, wholeWriteOff(manager.id))).rejects.toThrow(
      /only while something is still owed/,
    );
  });

  it("refuses a repayment on it, and the void of one made before, even for the owner", async () => {
    const { debt, manager } = await advance();
    const { debt: repaid } = await recordRepayment(
      {
        clientMutationId: crypto.randomUUID(),
        debtId: debt.id,
        date: toBusinessDay("2026-09-07"),
        amount: 1_000,
        account: "CASH",
      },
      manager,
    );
    await writeOff(debt.id, wholeWriteOff(manager.id));

    await expect(
      db.repayment.create({
        data: {
          debtId: debt.id,
          date: businessDayToDate(toBusinessDay("2026-09-08")),
          amount: 1_000,
          account: "CASH",
          clientMutationId: crypto.randomUUID(),
        },
      }),
    ).rejects.toThrow(/takes no repayment and loses none/);
    await expect(
      asOwner(
        `UPDATE repayments SET "voidedAt" = now(), "voidedById" = ${literal(manager.id)}, "voidReason" = 'typed twice' WHERE id = ${literal(repaid.repayments[0]!.id)}`,
      ),
    ).rejects.toThrow(/takes no repayment and loses none/);
  });
});

describe("a task the application opened", () => {
  it("names no author, and a paper has one renewal task at most", async () => {
    const manager = await createManager(`tasks-${crypto.randomUUID()}@test.local`);
    const motorcycle = await createMotorcycle({ number: 1 });
    const paper = await db.motorcyclePaper.create({
      data: { motorcycleId: motorcycle.id, kind: "INSURANCE" },
    });

    await expectRefusedBy(
      db.task.create({ data: { title: "Renew", automatic: true, createdById: manager.id } }),
      "tasks_automatic_has_no_author",
    );

    await db.task.create({ data: { title: "Renew", automatic: true, paperId: paper.id } });
    const onePerPaper = await refusedBy("tasks_paperId_key");
    await expect(
      db.task.create({ data: { title: "Renew again", automatic: true, paperId: paper.id } }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(onePerPaper.source).toBe("tasks_paperId_key");
  });
});

describe("what a manager tunes is one row, within its bounds", () => {
  const settings = (data: Prisma.FleetSettingsUpdateInput) =>
    db.fleetSettings.update({ where: { fleetId: LEGACY_FLEET_ID }, data });

  it("starts as the domain's defaults: the columns' defaults are DEFAULT_FLEET_SETTINGS", async () => {
    const row = await db.fleetSettings.findUniqueOrThrow({ where: { fleetId: LEGACY_FLEET_ID } });
    const {
      fleetId: _fleetId,
      createdAt: _created,
      updatedAt: _updated,
      remindersFrom,
      ...figures
    } = row;
    expect({ ...figures, remindersFrom }).toEqual({
      ...DEFAULT_FLEET_SETTINGS,
      expectedPaperKinds: [...DEFAULT_FLEET_SETTINGS.expectedPaperKinds],
      expectedDriverPaperKinds: [...DEFAULT_FLEET_SETTINGS.expectedDriverPaperKinds],
    });
  });

  it("holds one settings row per fleet, which the application may not add for another fleet", async () => {
    await expect(
      db.fleetSettings.create({ data: { fleetId: crypto.randomUUID() } }),
    ).rejects.toThrow(/row-level security policy for table "fleet_settings"/);
    const missingFleet = crypto.randomUUID();
    await expect(
      asOwner(`INSERT INTO fleet_settings ("fleetId") VALUES (${literal(missingFleet)})`),
    ).rejects.toThrow(/fleet_settings_fleetId_fkey/);
    await expect(db.fleetSettings.create({ data: { fleetId: LEGACY_FLEET_ID } })).rejects.toSatisfy(
      (error) => isUniqueViolation(error, "fleet_settings_pkey"),
    );
    const otherFleetId = crypto.randomUUID();
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (${literal(otherFleetId)}, 'Other fleet', 'ACTIVE')`,
    );
    await expect(
      asOwner(`INSERT INTO fleet_settings ("fleetId") VALUES (${literal(otherFleetId)})`),
    ).resolves.toBeUndefined();
  });

  it("refuses a reminder at an hour no day has, and a change of hours half dated", async () => {
    await expectRefusedBy(
      settings({ missingRevenueRemindAt: 1440 }),
      "fleet_settings_reminder_times",
    );
    await expectRefusedBy(
      settings({ remindersFrom: businessDayToDate(toBusinessDay("2026-09-28")) }),
      "fleet_settings_reminders_dated_whole",
    );
  });

  it("refuses a window, a threshold or a band out of bounds", async () => {
    await expectRefusedBy(settings({ catchUpDays: 0 }), "fleet_settings_windows");
    for (const repairBillDays of [-1, 366]) {
      await expectRefusedBy(
        settings({ repairBillDays }),
        "fleet_settings_repair_bill_days",
        String(repairBillDays),
      );
    }
    // None at all is a choice: only the immobilisations still running are offered.
    await expect(settings({ repairBillDays: 0 })).resolves.toMatchObject({ repairBillDays: 0 });
    await expectRefusedBy(settings({ confirmTakingsFromRate: 100 }), "fleet_settings_thresholds");
    await expectRefusedBy(
      settings({ completenessPoorFrom: 99 }),
      "fleet_settings_completeness_bands_rise",
    );
  });

  it("refuses a paper kind nobody knows, a language not shipped, a name that breaks a header", async () => {
    await expectRefusedBy(
      settings({ expectedPaperKinds: ["PASSPORT"] }),
      "fleet_settings_expected_paper_kinds_known",
    );
    await expectRefusedBy(
      settings({ expectedDriverPaperKinds: ["PASSPORT"] }),
      "fleet_settings_expected_driver_paper_kinds_known",
    );
    await expect(settings({ locale: { connect: { code: "de" } } })).rejects.toThrow(
      /No 'Locale' record/,
    );
    for (const mailSenderName of ["", " Fleet", "Fleet <ops>", "Fleet\r\nBcc: x"]) {
      await expectRefusedBy(
        settings({ mailSenderName }),
        "fleet_settings_mail_sender_name",
        mailSenderName,
      );
    }
  });

  it("is never truncated, even by its owner", async () => {
    await refusedBy("fleet_settings_refuse_truncate");
    await expect(asOwner(`TRUNCATE fleet_settings`)).rejects.toThrow(/cannot be truncated/);
  });
});

describe("the currency and the time zone are fixed once the books hold an amount", () => {
  const currency = (currencyCode: string, minorUnitExponent: number) =>
    db.operation.update({
      where: { fleetId: LEGACY_FLEET_ID },
      data: { currencyCode, minorUnitExponent },
    });

  // The operations row outlives the reset: the seed is put back, as its owner,
  // past the triggers that would refuse it once a test left money behind.
  afterEach(restoreSeededTerms);

  /** The error a write met, for a refusal a trigger raises under a constraint's name. */
  const refusal = (write: Promise<unknown>) =>
    write.then(
      () => null,
      (error: unknown) => error,
    );

  it("lets an empty book change its currency", async () => {
    await expect(currency("USD", 2)).resolves.toMatchObject({ currencyCode: "USD" });
  });

  it("refuses a new code or a new exponent once a motorcycle is on the books", async () => {
    await createMotorcycle();
    const name = "operations_currency_fixed_once_money_exists";
    await refusedBy(name);
    for (const write of [
      currency("USD", OPERATION.currency.minorUnitExponent),
      currency(OPERATION.currency.code, 2),
    ]) {
      const error = await refusal(write);
      expect(violatesConstraint(error, name)).toBe(true);
      expect(String(error)).toMatch(/the currency cannot change/);
    }
    // Its owner meets the same trigger.
    await expect(asOwner(`UPDATE operations SET "currencyCode" = 'USD'`)).rejects.toThrow(
      /currency cannot change/,
    );
    // Anything else on the row but the zone still changes.
    await expect(
      db.operation.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { defaultDailyTarget: 7_000 },
      }),
    ).resolves.toMatchObject({ defaultDailyTarget: 7_000 });
  });

  it("refuses a new time zone once a motorcycle is on the books, as it refuses the currency", async () => {
    const name = "operations_time_zone_fixed_once_money_exists";
    await refusedBy(name);
    await expect(
      db.operation.update({ where: { fleetId: LEGACY_FLEET_ID }, data: { timeZone: "UTC" } }),
    ).resolves.toMatchObject({ timeZone: "UTC" });

    await createMotorcycle();
    const error = await refusal(
      db.operation.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { timeZone: "America/Sao_Paulo" },
      }),
    );
    expect(violatesConstraint(error, name)).toBe(true);
    expect(String(error)).toMatch(/the time zone cannot change/);
    // Refused for being fixed before being read as a zone at all.
    const unknown = await refusal(
      db.operation.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { timeZone: "Mars/Olympus" },
      }),
    );
    expect(violatesConstraint(unknown, name)).toBe(true);
    // Its owner meets the same trigger; the zone it already holds is no change.
    await expect(asOwner(`UPDATE operations SET "timeZone" = 'America/Sao_Paulo'`)).rejects.toThrow(
      /time zone cannot change/,
    );
    await expect(asOwner(`UPDATE operations SET "timeZone" = 'UTC'`)).resolves.toBeUndefined();
  });

  it("refuses both once a count is all the books hold, for the owner too", async () => {
    // A count of an empty drawer against empty books: no motorcycle, no line.
    await db.cashCount.create({
      data: {
        date: businessDayToDate(toBusinessDay("2026-09-07")),
        account: "CASH",
        countedAmount: 0,
        bookBalance: 0,
        variance: 0,
        clientMutationId: crypto.randomUUID(),
      },
    });
    expect(await db.ledgerEntry.count()).toBe(0);

    const fixedCurrency = "operations_currency_fixed_once_money_exists";
    const fixedZone = "operations_time_zone_fixed_once_money_exists";
    await refusedBy(fixedCurrency);
    await refusedBy(fixedZone);
    expect(
      violatesConstraint(
        await refusal(currency("USD", OPERATION.currency.minorUnitExponent)),
        fixedCurrency,
      ),
    ).toBe(true);
    expect(
      violatesConstraint(
        await refusal(
          db.operation.update({ where: { fleetId: LEGACY_FLEET_ID }, data: { timeZone: "UTC" } }),
        ),
        fixedZone,
      ),
    ).toBe(true);
    await expect(asOwner(`UPDATE operations SET "currencyCode" = 'USD'`)).rejects.toThrow(
      /currency cannot change/,
    );
    await expect(asOwner(`UPDATE operations SET "timeZone" = 'UTC'`)).rejects.toThrow(
      /time zone cannot change/,
    );
  });

  it("names every table that holds an amount, and no other, which the Settings form reads too", async () => {
    // What an amount is, is read from the catalogue and not from a list of
    // column names kept here: a count's three figures were none of the names
    // this test knew, and the function went without `cash_counts`. Every
    // whole-number column is an amount unless it is named below as something
    // else, so a table added later is either named by the function or said
    // here, column by column, to hold no money.
    const NOT_AN_AMOUNT: Readonly<Record<string, readonly string[]>> = {
      attachments: ["sizeBytes"],
      upload_tickets: ["sizeBytes"],
      contribution_transfers: ["minorUnitExponent"],
      motorcycles: ["number"],
      pending_object_deletions: ["attempts"],
      scheduler_runs: ["failedAttempts"],
      platform_job_runs: ["failedAttempts"],
      sign_in_attempts: ["attempts"],
      // Signature counter from the authenticator, not money.
      webauthn_credentials: ["counter"],
      // TOTP time-window counter (anti-replay), not money.
      totp_credentials: ["lastStep"],
      // What a fleet pays the platform, in the platform's francs: not the books'.
      subscription_payments: ["amount", "months"],
      // A copy of that payment, shown in the notice, and how many days the
      // reminder counted. Neither figure is an amount in the fleet's books.
      account_notices: ["amount", "days"],
      // The VAT the platform's invoices print, a percentage: not the books'.
      platform_settings: ["vatRatePercent"],
    };
    // The terms themselves, and what a manager tunes: days, hours, rates.
    const SETTINGS = ["operations", "fleet_settings"];

    const wholeNumbers = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t
          ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
         AND c.data_type IN ('smallint', 'integer', 'bigint')
         AND c.table_name NOT LIKE '\\_prisma%'
       ORDER BY 1, 2
    `;
    const holdingAmounts = [
      ...new Set(
        wholeNumbers
          .filter(({ table_name }) => !SETTINGS.includes(table_name))
          .filter(
            ({ table_name, column_name }) => !NOT_AN_AMOUNT[table_name]?.includes(column_name),
          )
          .map(({ table_name }) => table_name),
      ),
    ].sort();
    expect(holdingAmounts).toContain("cash_counts");
    expect(holdingAmounts.length).toBeGreaterThan(10);

    const [definition] = await db.$queryRaw<{ body: string }[]>`
      SELECT pg_get_functiondef('books_hold_amounts'::regproc) AS body
    `;
    const named = [...definition!.body.matchAll(/FROM "(\w+)"/g)].map(([, table]) => table).sort();
    expect(named).toEqual(holdingAmounts);

    // A name above that the schema no longer holds would excuse nothing, and
    // would hide a column renamed into an amount.
    const known = new Set(wholeNumbers.map((row) => `${row.table_name}.${row.column_name}`));
    for (const [table, columns] of Object.entries(NOT_AN_AMOUNT)) {
      for (const column of columns) {
        expect(known.has(`${table}.${column}`), `${table}.${column}`).toBe(true);
      }
    }
  });

  it("refuses a time zone PostgreSQL cannot read", async () => {
    await refusedBy("operations_time_zone_known");
    const error = await refusal(
      db.operation.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { timeZone: "Mars/Olympus" },
      }),
    );
    expect(violatesConstraint(error, "operations_time_zone_known")).toBe(true);
  });
});
