import { beforeEach, describe, expect, it } from "vitest";
import { enterActor, LEGACY_FLEET_ID, type Prisma } from "@mtm/database";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { voidExpense } from "../../src/documents/expenses";
import {
  asOwner,
  createManager,
  createMotorcycle,
  db,
  literal,
  resetDatabase,
  writtenExpense,
} from "../support/helpers";
import { onDatabaseClock } from "../support/clock";

/**
 * When a row was written, and which fiche it belongs to.
 *
 * Instants are stored with their zone and maintained by the database rather
 * than by whichever writer got there first; a `createdAt` never moves; and a
 * correction carries its predecessor's lineage, with a reason on the trail.
 */
beforeEach(resetDatabase);

describe("instants carry their time zone", () => {
  /**
   * `timestamp without time zone` records a wall-clock reading and forgets
   * where it was taken. node-pg then parses it in the *process* time zone, so
   * a worker started outside UTC read every stored instant hours off: session
   * expiry, the sign-in throttle window, `occurredAt` on the audit trail.
   * Business days stay `date` — a fleet's calendar day is a date in its own
   * zone, not an instant.
   */
  it("stores every instant as timestamptz, never a naive timestamp", async () => {
    const naive = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name <> '_prisma_migrations'
        AND data_type = 'timestamp without time zone'
      ORDER BY table_name, column_name
    `;
    expect(naive).toEqual([]);
  });

  it("round-trips an instant unchanged when the session is not in UTC", async () => {
    // +05:30 — a half-hour offset also catches code that only ever tested
    // against whole-hour zones.
    const written = new Date("2026-09-07T23:45:00.000Z");
    const readBack = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE 'Asia/Kolkata'`);
      const created = await tx.auditEvent.create({
        data: {
          occurredAt: written,
          action: "CREATE",
          entityType: "Motorcycle",
          entityId: crypto.randomUUID(),
        },
        select: { id: true },
      });
      const row = await tx.auditEvent.findUniqueOrThrow({
        where: { id: created.id },
        select: { occurredAt: true },
      });
      return row.occurredAt;
    });
    expect(readBack.toISOString()).toBe(written.toISOString());
  });
});

describe("row timestamps are maintained by the database", () => {
  it("stamps updatedAt on a raw UPDATE that never mentions it", async () => {
    // The stamp is the database's own clock, compared with the application's.
    await onDatabaseClock();
    const motorcycle = await createMotorcycle();
    await db.$executeRaw`UPDATE motorcycles SET notes = 'from psql' WHERE id = ${motorcycle.id}`;
    const after = await db.motorcycle.findUniqueOrThrow({
      where: { id: motorcycle.id },
      select: { notes: true, updatedAt: true },
    });
    expect(after.notes).toBe("from psql");
    expect(after.updatedAt.getTime()).toBeGreaterThan(motorcycle.updatedAt.getTime());
  });

  it("leaves updatedAt alone when the update changes nothing", async () => {
    const motorcycle = await createMotorcycle();
    // Prisma sends a fresh `updatedAt` on every write. A row that did not move
    // must not look as though it did.
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { make: motorcycle.make },
    });
    const after = await db.motorcycle.findUniqueOrThrow({
      where: { id: motorcycle.id },
      select: { updatedAt: true },
    });
    expect(after.updatedAt.toISOString()).toBe(motorcycle.updatedAt.toISOString());
  });

  it("refuses to let createdAt move", async () => {
    const motorcycle = await createMotorcycle();
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { createdAt: new Date("2000-01-01T00:00:00.000Z"), notes: "backdated" },
    });
    const after = await db.motorcycle.findUniqueOrThrow({
      where: { id: motorcycle.id },
      select: { createdAt: true, notes: true },
    });
    expect(after.createdAt.toISOString()).toBe(motorcycle.createdAt.toISOString());
    expect(after.notes).toBe("backdated");
  });

  it("keeps every table that has updatedAt under a trigger", async () => {
    const unguarded = await db.$queryRaw<{ table_name: string }[]>`
      SELECT c.table_name
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.column_name = 'updatedAt'
        AND NOT EXISTS (
          SELECT 1 FROM pg_trigger t
          WHERE t.tgrelid = format('public.%I', c.table_name)::regclass
            AND NOT t.tgisinternal
            AND t.tgfoid = 'maintain_row_timestamps'::regproc
        )
      ORDER BY c.table_name
    `;
    expect(unguarded).toEqual([]);
  });
});

describe("a created_at never moves, on the rows that have no updatedAt", () => {
  /**
   * `freeze_created_at` pins the column rather than refusing the write: a
   * session's `lastSeenAt` moves on every request, and the write that moves it
   * must not be able to backdate when the session was opened. The tables are
   * read from the catalogue, so one carrying the trigger is covered the day it
   * is added.
   */
  async function guarded(): Promise<string[]> {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT DISTINCT c.relname AS table_name
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND t.tgfoid = 'freeze_created_at'::regproc
      ORDER BY 1
    `;
    return rows.map((row) => row.table_name);
  }

  it("guards the session, the device and the push subscription", async () => {
    // A connection event's moment is refused outright instead
    // (`connection_event_scrub_only`, in append-only.test.ts): its row only
    // ever loses personal fields, so nothing has to be repaired.
    expect(await guarded()).toEqual([
      "email_verifications",
      "mfa_pending",
      "password_resets",
      "platform_operators",
      "push_subscriptions",
      "sessions",
      "totp_credentials",
      "trusted_devices",
      "webauthn_challenges",
      "webauthn_credentials",
    ]);
  });

  it("leaves createdAt where it was, whatever the update says", async () => {
    const manager = await createManager(`frozen-${crypto.randomUUID()}@test.local`);
    // Second-factor rows are visible only to the holder.
    enterActor(manager.id);
    const token = crypto.randomUUID();
    const rows: Record<string, string> = {
      sessions: (
        await db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.user_id', ${manager.id}, true)`;
          return tx.session.create({
            data: {
              tokenHash: `hash-${token}`,
              userId: manager.id,
              fleetId: LEGACY_FLEET_ID,
              expiresAt: new Date(Date.now() + 86_400_000),
            },
          });
        })
      ).id,
      trusted_devices: (
        await db.trustedDevice.create({
          data: { tokenHash: `device-${token}`, userId: manager.id },
        })
      ).tokenHash,
      push_subscriptions: (
        await db.pushSubscription.create({
          data: {
            userId: manager.id,
            endpoint: `https://push.example.test/${token}`,
            p256dh: "key",
            auth: "auth",
          },
        })
      ).id,
      webauthn_credentials: (
        await db.webAuthnCredential.create({
          data: {
            userId: manager.id,
            credentialId: `cred-${token}`,
            publicKey: "cHVibGlj",
          },
        })
      ).id,
      totp_credentials: (
        await db.totpCredential.create({
          data: {
            userId: manager.id,
            secret: Uint8Array.from([
              1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
            ]),
          },
        })
      ).id,
      webauthn_challenges: (
        await db.webAuthnChallenge.create({
          data: {
            id: `challenge-${token}`,
            userId: manager.id,
            purpose: "registration",
            challenge: "challenge",
            expiresAt: new Date(Date.now() + 60_000),
          },
        })
      ).id,
      mfa_pending: (
        await db.mfaPending.create({
          data: {
            tokenHash: `mfa-${token}`,
            userId: manager.id,
            expectedPasswordHash: "hash",
            expiresAt: new Date(Date.now() + 60_000),
          },
        })
      ).tokenHash,
      password_resets: (
        await db.passwordReset.create({
          data: {
            userId: manager.id,
            tokenHash: `reset-${token}`,
            expiresAt: new Date(Date.now() + 60_000),
          },
        })
      ).id,
      email_verifications: (
        await db.emailVerification.create({
          data: {
            userId: manager.id,
            email: manager.email ?? "frozen@example.test",
            tokenHash: `verify-${token}`,
            expiresAt: new Date(Date.now() + 60_000),
          },
        })
      ).id,
      platform_operators: manager.id,
    };
    await asOwner(`INSERT INTO platform_operators ("userId") VALUES (${literal(manager.id)})`);

    for (const table of await guarded()) {
      const key =
        table === "trusted_devices" || table === "mfa_pending"
          ? '"tokenHash"'
          : table === "platform_operators"
            ? '"userId"'
            : "id";
      const before = await db.$queryRawUnsafe<{ created: Date }[]>(
        `SELECT "createdAt" AS created FROM "${table}" WHERE ${key} = ${literal(rows[table]!)}`,
      );
      // Owner can UPDATE every table; the application role cannot on consumed
      // rows (challenges, MFA pending). The trigger must hold either way.
      await asOwner(
        `UPDATE "${table}" SET "createdAt" = '2000-01-01T00:00:00Z' WHERE ${key} = ${literal(rows[table]!)}`,
      );
      const after = await db.$queryRawUnsafe<{ created: Date }[]>(
        `SELECT "createdAt" AS created FROM "${table}" WHERE ${key} = ${literal(rows[table]!)}`,
      );
      expect(after[0]!.created.toISOString(), table).toBe(before[0]!.created.toISOString());
    }
  });
});

describe("a correction stays on its predecessor's lineage", () => {
  /**
   * A void plus a successor is what a correction is, and the
   * lineage is what ties the two together. Until now only the services proved
   * it: a maintenance script could write a successor to a live document, to a
   * document of another lineage, or a second live one — and the history panel
   * would read a fiche that never existed. The first two are proven on every
   * money table in `money-documents.test.ts`; the second live one here.
   */
  const DAY = businessDayToDate(toBusinessDay("2026-09-07"));

  /** An expense, voided, ready to be replaced. */
  async function voided() {
    const manager = await createManager(`lineage-${crypto.randomUUID()}@test.local`);
    const expense = await writtenExpense({ createdById: manager.id });
    await voidExpense(expense.id, "typed twice", manager);
    return db.expense.findUniqueOrThrow({ where: { id: expense.id } });
  }

  /** What a successor stores, bar the lineage it claims. */
  function successor(overrides: {
    correctsId?: string | null;
    lineageId?: string;
  }): Prisma.ExpenseUncheckedCreateInput {
    return {
      date: DAY,
      category: "FUEL",
      amount: 2_000,
      account: "CASH",
      description: "Fuel, as invoiced",
      clientMutationId: crypto.randomUUID(),
      ...overrides,
    };
  }

  it("keeps one live document per lineage", async () => {
    const predecessor = await voided();
    const line = (expenseId: string) => ({
      account: "CASH" as const,
      amount: -2_000,
      date: DAY,
      kind: "EXPENSE" as const,
      expenseId,
    });
    await db.$transaction(async (tx) => {
      const first = await tx.expense.create({
        data: successor({ correctsId: predecessor.id, lineageId: predecessor.lineageId }),
      });
      await tx.ledgerEntry.create({ data: line(first.id) });
    });

    await expect(
      db.expense.create({
        data: successor({ correctsId: predecessor.id, lineageId: predecessor.lineageId }),
      }),
    ).rejects.toThrow(/expenses_one_live_per_lineage/);
  });
});

describe("a correction says why, on the audit trail", () => {
  // Every correction carries a reason and a lineage: void
  // and revert. The services always wrote them; nothing but the services made
  // them true, so a trail with an unexplained void was one INSERT away.
  const event = (overrides: Partial<Prisma.AuditEventUncheckedCreateInput>) => ({
    action: "VOID",
    entityType: "Expense",
    entityId: crypto.randomUUID(),
    ...overrides,
  });

  it("refuses a void, a correction or a revert with no reason", async () => {
    for (const action of ["VOID", "CORRECT", "REVERT"]) {
      await expect(
        db.auditEvent.create({
          data: event({ action, reason: null, lineageId: crypto.randomUUID() }),
        }),
        action,
      ).rejects.toThrow(/audit_events_correction_is_explained/);
      await expect(
        db.auditEvent.create({
          data: event({ action, reason: "   ", lineageId: crypto.randomUUID() }),
        }),
        action,
      ).rejects.toThrow(/audit_events_correction_is_explained/);
    }
  });

  it("refuses one that names no lineage", async () => {
    await expect(
      db.auditEvent.create({ data: event({ reason: "typed twice", lineageId: null }) }),
    ).rejects.toThrow(/audit_events_correction_has_lineage/);
  });

  it("leaves a creation and a credential change alone: neither corrects anything", async () => {
    for (const action of ["CREATE", "PASSWORD_CHANGED", "SESSION_REVOKED"]) {
      await expect(
        db.auditEvent.create({ data: event({ action, reason: null, lineageId: null }) }),
        action,
      ).resolves.toMatchObject({ action });
    }
  });

  it("accepts a void that says why and which fiche it belongs to", async () => {
    await expect(
      db.auditEvent.create({
        data: event({ reason: "typed twice", lineageId: crypto.randomUUID() }),
      }),
    ).resolves.toMatchObject({ action: "VOID" });
  });
});
