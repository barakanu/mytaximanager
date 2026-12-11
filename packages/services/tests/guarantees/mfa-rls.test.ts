import type { AsyncLocalStorage } from "node:async_hooks";
import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet, runWithActor } from "@mtm/database";
import { exportPersonalData } from "../../src/identity/personal-data-export";
import { signupFleet } from "../../src/identity/signup";
import { asOwner, createManager, db, literal, resetDatabase } from "../support/helpers";

beforeEach(resetDatabase);

/**
 * A request that names nobody. The suite's connection still defaults the
 * fleet; the actor GUC is what these policies read, and it is empty here.
 */
function outsideAnyTenant<T>(work: () => T): T {
  const stores = globalThis as {
    __mtmFleetAls?: AsyncLocalStorage<string>;
    __mtmActorAls?: AsyncLocalStorage<string>;
  };
  const withoutActor = () => (stores.__mtmActorAls ? stores.__mtmActorAls.exit(work) : work());
  return stores.__mtmFleetAls ? stores.__mtmFleetAls.exit(withoutActor) : withoutActor();
}

async function countOf(table: string): Promise<number> {
  const [row] = await db.$queryRawUnsafe<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM "${table}"`,
  );
  return row?.n ?? 0;
}

describe("second-factor rows", () => {
  it("shows a connection that names nobody nothing, and the holder only their own", async () => {
    const holder = await createManager("holder@test.local");
    const other = await createManager("other-holder@test.local");
    // Twenty 0xAB bytes. A high-entropy hex literal assigned to `secret`
    // is what gitleaks calls a generic API key.
    await asOwner(
      `INSERT INTO totp_credentials (id, "userId", secret)
       VALUES (${literal(crypto.randomUUID())}, ${literal(holder.id)}, decode(repeat('ab', 20), 'hex'))`,
    );
    await asOwner(
      `INSERT INTO webauthn_credentials (id, "userId", "credentialId", "publicKey")
       VALUES (${literal(crypto.randomUUID())}, ${literal(holder.id)}, 'cred-holder', 'cHVibGlj')`,
    );
    await asOwner(
      `INSERT INTO webauthn_challenges (id, "userId", purpose, challenge, "expiresAt")
       VALUES ('chal-holder', ${literal(holder.id)}, 'authentication', 'abc', now() + interval '5 minutes')`,
    );
    await asOwner(
      `INSERT INTO mfa_pending ("tokenHash", "userId", "expectedPasswordHash", "expiresAt")
       VALUES ('pending-holder', ${literal(holder.id)}, 'hash', now() + interval '5 minutes')`,
    );

    const hidden = await outsideAnyTenant(async () => ({
      totp: await countOf("totp_credentials"),
      passkey: await countOf("webauthn_credentials"),
      challenge: await countOf("webauthn_challenges"),
      pending: await countOf("mfa_pending"),
    }));
    expect(hidden).toEqual({ totp: 0, passkey: 0, challenge: 0, pending: 0 });

    const ownSecret = await runWithActor(holder.id, async () => {
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT octet_length(secret)::int AS n FROM totp_credentials
      `;
      return row?.n ?? 0;
    });
    expect(ownSecret).toBe(20);

    const foreign = await runWithActor(other.id, async () => countOf("totp_credentials"));
    expect(foreign).toBe(0);
  });

  it("still refuses another fleet's account export", async () => {
    const manager = await createManager("home-export@test.local");
    const elsewhere = await signupFleet({
      name: "Elsewhere",
      fleetName: "Other cabs",
      username: "elsewhere-mfa-rls",
      email: "elsewhere-mfa-rls@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterFleet(manager.fleetId);
    await expect(exportPersonalData("user", elsewhere.userId, manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
