import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet, prisma, runWithFleet } from "@mtm/database";
import { signupFleet } from "../../src/identity/signup";
import { refusedBy } from "../support/catalogue";
import {
  asOwner,
  createManager,
  createPartner,
  createPlatformOperator,
  db,
  literal,
  resetDatabase,
} from "../support/helpers";

/**
 * What the database itself holds about the commercial loop, with no service
 * in the way: what a fleet may write moves only under an operator, a payment
 * is born declared unless an operator writes it, a decided payment does not
 * move, a reference never changes, and the cross-fleet reads refuse anyone
 * who does not run the platform.
 */

beforeEach(resetDatabase);

async function otherFleet(username: string) {
  return signupFleet({
    name: "Owner",
    fleetName: `Fleet ${username}`,
    username,
    email: `${username}@example.test`,
    password: "correct-horse-battery-staple",
    timeZone: "UTC",
    currencyCode: "XOF",
  });
}

/** One transaction under the application role, naming a fleet and an actor. */
async function asApp<T>(
  fleetId: string,
  actorId: string | null,
  work: (tx: typeof prisma) => Promise<T>,
) {
  return runWithFleet(fleetId, () =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.fleet_id', ${fleetId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', ${actorId ?? ""}, true)`;
      return work(tx as unknown as typeof prisma);
    }),
  );
}

describe("the refusals below", () => {
  it("each name a constraint or a trigger the catalogue holds", async () => {
    for (const name of [
      "fleets_billing_is_the_platforms",
      "fleets_reference_shape",
      "fleets_billing_address_length",
      "subscription_payments_declared_has_a_declarer",
      "subscription_payments_decided_once",
      "subscription_payments_refusal_says_why",
      "subscription_payments_confirmation_is_whole",
      "subscription_payments_credit_note_shape",
      "subscription_payments_credit_note_needs_invoice",
      "invitations_accepted_or_revoked",
      "platform_settings_singleton",
      "platform_settings_are_the_operators",
      "platform_settings_are_not_deleted",
    ]) {
      await refusedBy(name);
    }
  });
});

describe("what a fleet may write", () => {
  it("moves only under a platform operator's actor", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.fleet.update({
          where: { id: manager.fleetId },
          data: { status: "ACTIVE", paidThroughOn: new Date("2099-01-01") },
        }),
      ),
    ).rejects.toThrow(new RegExp("fleets_billing_is_the_platforms"));
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.fleet.update({
          where: { id: manager.fleetId },
          data: { paidThroughOn: new Date("2099-01-01") },
        }),
      ),
    ).resolves.toMatchObject({ id: manager.fleetId });
  });

  it("lets a manager rename the fleet without an operator", async () => {
    const manager = await createManager();
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.fleet.update({
          where: { id: manager.fleetId },
          data: { name: "Renamed", contactPhone: "+000", billingAddress: "1 Rue Example" },
        }),
      ),
    ).resolves.toMatchObject({ name: "Renamed", billingAddress: "1 Rue Example" });
  });

  it("refuses an empty billing address", async () => {
    const manager = await createManager();
    await expect(
      asOwner(`UPDATE fleets SET "billingAddress" = '' WHERE id = ${literal(manager.fleetId)}`),
    ).rejects.toThrow(new RegExp("fleets_billing_address_length"));
  });

  it("never changes a reference or the acceptance of the terms, even for the owner", async () => {
    const manager = await createManager();
    await expect(
      asOwner(`UPDATE fleets SET reference = 'MT-222222' WHERE id = ${literal(manager.fleetId)}`),
    ).rejects.toThrow(/cannot change/);
    await expect(
      asOwner(`UPDATE fleets SET "termsAcceptedAt" = now() WHERE id = ${literal(manager.fleetId)}`),
    ).rejects.toThrow(/cannot change/);
  });

  it("refuses a reference that could be misread", async () => {
    await expect(
      asOwner(
        `INSERT INTO fleets (id, name, reference) VALUES (gen_random_uuid(), 'Bad', 'MT-0O1IL5')`,
      ),
    ).rejects.toThrow(new RegExp("fleets_reference_shape"));
  });
});

describe("a payment", () => {
  const declared = {
    status: "DECLARED",
    method: "CASH",
    amount: 5_000,
    currencyCode: "XOF",
    months: 1,
    plan: "ESSENTIAL",
    paidOn: new Date("2026-10-15"),
  };

  it("is born declared, by someone, unless an operator writes it", async () => {
    const manager = await createManager();
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.subscriptionPayment.create({ data: { ...declared, fleetId: manager.fleetId } }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_declared_has_a_declarer"));
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.subscriptionPayment.create({
          data: {
            ...declared,
            fleetId: manager.fleetId,
            status: "CONFIRMED",
            coversFrom: new Date("2026-10-16"),
            coversThrough: new Date("2026-11-15"),
            receiptNumber: "MT-AAAAAA-001",
            decidedById: manager.id,
            decidedAt: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("lets a manager withdraw a declaration, and an operator decide once", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    const operator = await createPlatformOperator();
    const payment = await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.create({
        data: { ...declared, fleetId: manager.fleetId, declaredById: manager.id },
      }),
    );
    // A partner cannot withdraw; the policy hides the row.
    const byPartner = await asApp(manager.fleetId, partner.id, (tx) =>
      tx.subscriptionPayment.updateMany({
        where: { id: payment.id },
        data: {
          status: "REJECTED",
          decidedById: partner.id,
          decidedAt: new Date(),
          note: "no",
        },
      }),
    );
    expect(byPartner.count).toBe(0);
    // A manager withdraws: DECLARED becomes REJECTED under their own actor.
    await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.update({
        where: { id: payment.id },
        data: {
          status: "REJECTED",
          decidedById: manager.id,
          decidedAt: new Date(),
          note: "Withdrawn by the fleet",
        },
      }),
    );
    const again = await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.create({
        data: {
          ...declared,
          fleetId: manager.fleetId,
          declaredById: manager.id,
          payerReference: "SECOND",
        },
      }),
    );
    const confirm = {
      status: "CONFIRMED",
      coversFrom: new Date("2026-10-16"),
      coversThrough: new Date("2026-11-15"),
      receiptNumber: "MT-AAAAAA-001",
      decidedAt: new Date(),
    };
    // A manager cannot confirm: WITH CHECK only allows REJECTED.
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: again.id },
          data: { ...confirm, decidedById: manager.id },
        }),
      ),
    ).rejects.toThrow(/row-level security|new row violates/);
    await asApp(manager.fleetId, operator.id, (tx) =>
      tx.subscriptionPayment.update({
        where: { id: again.id },
        data: { ...confirm, decidedById: operator.id },
      }),
    );
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: again.id },
          data: { status: "REJECTED", note: "late" },
        }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_decided_once"));
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: again.id },
          data: { status: "VOIDED", note: "x", amount: 1 },
        }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_decided_once"));
    await asApp(manager.fleetId, operator.id, (tx) =>
      tx.subscriptionPayment.update({
        where: { id: again.id },
        data: { status: "VOIDED", note: "Twice", creditNoteNumber: "AVO-2026-0001" },
      }),
    );
    await expect(
      asOwner(`DELETE FROM subscription_payments WHERE id = ${literal(again.id)}`),
    ).rejects.toThrow(/cannot be deleted/);
  });

  it("refuses a credit note that is not numbered or not on a voided invoice", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    const payment = await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.create({
        data: { ...declared, fleetId: manager.fleetId, declaredById: manager.id },
      }),
    );
    await asApp(manager.fleetId, operator.id, (tx) =>
      tx.subscriptionPayment.update({
        where: { id: payment.id },
        data: {
          status: "CONFIRMED",
          coversFrom: new Date("2026-10-16"),
          coversThrough: new Date("2026-11-15"),
          receiptNumber: "FAC-2026-0001",
          decidedById: operator.id,
          decidedAt: new Date(),
        },
      }),
    );
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: { status: "VOIDED", note: "Twice", creditNoteNumber: "CN-1" },
        }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_credit_note_shape"));
    await expect(
      asOwner(
        `INSERT INTO subscription_payments (
           id, "fleetId", status, method, amount, "currencyCode", months, plan,
           "paidOn", "coversFrom", "coversThrough", "receiptNumber", "creditNoteNumber",
           "declaredById", "decidedById", "decidedAt"
         ) VALUES (
           gen_random_uuid(), ${literal(manager.fleetId)}, 'CONFIRMED', 'CASH', 5000, 'XOF', 1,
           'ESSENTIAL', '2026-10-15', '2026-10-16', '2026-11-15', 'FAC-2026-0099',
           'AVO-2026-0099', ${literal(manager.id)}, ${literal(operator.id)}, now()
         )`,
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_credit_note_needs_invoice"));
    await asApp(manager.fleetId, operator.id, (tx) =>
      tx.subscriptionPayment.update({
        where: { id: payment.id },
        data: { status: "VOIDED", note: "Twice", creditNoteNumber: "AVO-2026-0002" },
      }),
    );
  });

  it("names its reason when refused, and its receipt when confirmed", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    const payment = await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.create({
        data: { ...declared, fleetId: manager.fleetId, declaredById: manager.id },
      }),
    );
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: { status: "REJECTED", decidedById: operator.id, decidedAt: new Date() },
        }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_refusal_says_why"));
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: { status: "CONFIRMED", decidedById: operator.id, decidedAt: new Date() },
        }),
      ),
    ).rejects.toThrow(new RegExp("subscription_payments_confirmation_is_whole"));
  });

  it("stays inside its fleet", async () => {
    const manager = await createManager();
    const other = await otherFleet("isolated");
    await asApp(manager.fleetId, manager.id, (tx) =>
      tx.subscriptionPayment.create({
        data: { ...declared, fleetId: manager.fleetId, declaredById: manager.id },
      }),
    );
    const seen = await asApp(other.fleetId, other.userId, (tx) => tx.subscriptionPayment.count());
    expect(seen).toBe(0);
  });
});

describe("an invitation", () => {
  it("keeps its role, its fleet and its expiry; only its outcome moves", async () => {
    const manager = await createManager();
    const invitation = await asApp(manager.fleetId, manager.id, (tx) =>
      tx.invitation.create({
        data: {
          fleetId: manager.fleetId,
          role: "PARTNER",
          tokenHash: "digest",
          createdById: manager.id,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      }),
    );
    await expect(
      asOwner(`UPDATE invitations SET role = 'MANAGER' WHERE id = ${literal(invitation.id)}`),
    ).rejects.toThrow(/cannot change/);
    await expect(
      asOwner(
        `UPDATE invitations SET "revokedAt" = now(), "acceptedAt" = now(), "acceptedById" = ${literal(manager.id)} WHERE id = ${literal(invitation.id)}`,
      ),
    ).rejects.toThrow(new RegExp("invitations_accepted_or_revoked"));
    const other = await otherFleet("invite-isolated");
    expect(await asApp(other.fleetId, other.userId, (tx) => tx.invitation.count())).toBe(0);
  });
});

describe("whether a second factor is required", () => {
  it("is one row, locked on for every account, and never removed", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    const singleton = await refusedBy("platform_settings_singleton");
    const operators = await refusedBy("platform_settings_are_the_operators");
    await expect(asOwner(`INSERT INTO platform_settings (id) VALUES ('other')`)).rejects.toThrow(
      singleton,
    );
    // A manager never touches the flag; an operator cannot turn it off either
    // (requireMfa is frozen true — only updatedAt may move).
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.platformSettings.update({ where: { id: "current" }, data: { requireMfa: false } }),
      ),
    ).rejects.toThrow(operators);
    await expect(
      asApp(manager.fleetId, operator.id, (tx) =>
        tx.platformSettings.update({ where: { id: "current" }, data: { requireMfa: false } }),
      ),
    ).rejects.toThrow(/cannot change/);
    await expect(
      asOwner(`UPDATE platform_settings SET id = 'other' WHERE id = 'current'`),
    ).rejects.toThrow(/cannot change/);
    await refusedBy("platform_settings_are_not_deleted");
    await expect(asOwner(`DELETE FROM platform_settings WHERE id = 'current'`)).rejects.toThrow(
      /never removed/,
    );
  });
});

describe("the platform's coordinates", () => {
  it("are an operator's to write, never blank, and print one of three VAT regimes", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    const operators = await refusedBy("platform_settings_are_the_operators");
    const notBlank = await refusedBy("platform_settings_profile_not_blank");
    const regime = await refusedBy("platform_settings_vat_regime");
    const wave = { paymentMobileMoney: "Wave · +000 00" };
    // Where every fleet sends its money is not a manager's to change.
    await expect(
      asApp(manager.fleetId, manager.id, (tx) =>
        tx.platformSettings.update({ where: { id: "current" }, data: wave }),
      ),
    ).rejects.toThrow(operators);
    await asApp(manager.fleetId, operator.id, (tx) =>
      tx.platformSettings.update({ where: { id: "current" }, data: wave }),
    );
    await expect(
      asOwner(`UPDATE platform_settings SET "supportEmail" = '  ' WHERE id = 'current'`),
    ).rejects.toThrow(notBlank);
    await expect(
      asOwner(`UPDATE platform_settings SET "vatRegime" = 'none' WHERE id = 'current'`),
    ).rejects.toThrow(regime);
  });
});

describe("the operator's reads across fleets", () => {
  it("refuse anyone who does not run the platform", async () => {
    const manager = await createManager();
    await expect(
      asApp(manager.fleetId, manager.id, (tx) => tx.$queryRaw`SELECT * FROM platform_fleets()`),
    ).rejects.toThrow(/platform_operator_required/);
    await expect(
      asApp(manager.fleetId, manager.id, (tx) => tx.$queryRaw`SELECT * FROM platform_payments()`),
    ).rejects.toThrow(/platform_operator_required/);
    for (const read of [
      (tx: typeof prisma) => tx.$queryRaw`SELECT * FROM platform_accounts('', NULL)`,
      (tx: typeof prisma) =>
        tx.$queryRaw`SELECT * FROM platform_security_events(ARRAY['SIGN_IN_FAILED'], NULL, 10)`,
      (tx: typeof prisma) => tx.$queryRaw`SELECT * FROM platform_status()`,
      (tx: typeof prisma) => tx.$queryRaw`SELECT * FROM platform_mfa_coverage()`,
      (tx: typeof prisma) => tx.$queryRaw`SELECT platform_grant_operator(${manager.id}::uuid)`,
      (tx: typeof prisma) => tx.$queryRaw`SELECT platform_revoke_operator(${manager.id}::uuid)`,
    ]) {
      await expect(asApp(manager.fleetId, manager.id, read)).rejects.toThrow(
        /platform_operator_required/,
      );
    }
    expect(await db.platformOperator.count()).toBe(0);
  });

  it("are closed to the application for writing who runs the platform", async () => {
    const manager = await createManager();
    enterFleet(manager.fleetId);
    await expect(db.platformOperator.create({ data: { userId: manager.id } })).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe("who runs the platform, named from the console", () => {
  it("is named only as an active account, and never emptied", async () => {
    const operator = await createPlatformOperator();
    const manager = await createManager();
    await db.user.update({ where: { id: manager.id }, data: { isActive: false } });
    await expect(
      asApp(
        manager.fleetId,
        operator.id,
        (tx) => tx.$queryRaw`SELECT platform_grant_operator(${manager.id}::uuid)`,
      ),
    ).rejects.toThrow(/platform_operator_is_an_active_account/);
    await expect(
      asApp(
        operator.fleetId,
        operator.id,
        (tx) => tx.$queryRaw`SELECT platform_revoke_operator(${operator.id}::uuid)`,
      ),
    ).rejects.toThrow(/platform_keeps_an_operator/);
    expect(await db.platformOperator.count()).toBe(1);
  });

  it("counts a deactivated operator as none when the last active one would go", async () => {
    const operator = await createPlatformOperator();
    const dormant = await createPlatformOperator("dormant@test.local");
    await db.user.update({ where: { id: dormant.id }, data: { isActive: false } });
    await expect(
      asApp(
        operator.fleetId,
        operator.id,
        (tx) => tx.$queryRaw`SELECT platform_revoke_operator(${operator.id}::uuid)`,
      ),
    ).rejects.toThrow(/platform_keeps_an_operator/);
  });
});

describe("another account's sessions", () => {
  it("are closed by an operator, and by no manager of another fleet", async () => {
    const operator = await createPlatformOperator();
    const elsewhere = await otherFleet("elsewhere");
    const stranger = await createManager();
    const session = await runWithFleet(elsewhere.fleetId, () =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.fleet_id', ${elsewhere.fleetId}, true)`;
        await tx.$executeRaw`SELECT set_config('app.user_id', ${elsewhere.userId}, true)`;
        return tx.session.create({
          data: {
            tokenHash: "elsewhere-token",
            userId: elsewhere.userId,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        });
      }),
    );

    const byStranger = await asApp(stranger.fleetId, stranger.id, (tx) =>
      tx.session.deleteMany({ where: { userId: elsewhere.userId } }),
    );
    expect(byStranger.count).toBe(0);

    const asOperator = <T>(work: (tx: typeof prisma) => Promise<T>) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.user_id', ${operator.id}, true)`;
        return work(tx as unknown as typeof prisma);
      });
    expect(await asOperator((tx) => tx.session.count({ where: { id: session.id } }))).toBe(1);
    const byOperator = await asOperator((tx) =>
      tx.session.deleteMany({ where: { userId: elsewhere.userId } }),
    );
    expect(byOperator.count).toBe(1);
    expect(await asOperator((tx) => tx.session.count({ where: { id: session.id } }))).toBe(0);
  });
});
