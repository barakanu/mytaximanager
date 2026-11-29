import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashSecret, needsRehash, verifySecret } from "@mtm/platform/security";
import { restorePasswordAtCurrentCost } from "../../src/identity/accounts/credentials";
import { createUser, db, resetDatabase } from "../support/helpers";

beforeEach(resetDatabase);

describe("restorePasswordAtCurrentCost", () => {
  /**
   * Raising the work factor is worth nothing until it reaches the digests
   * already on disk, and signing in is the only moment the plaintext exists to
   * make that possible. These cover the upgrade and the two ways it must
   * decline: nothing to do, and a password that changed underneath.
   */
  const PASSWORD = "a-long-enough-password";

  async function accountStoredAtOldCost(): Promise<{ id: string; passwordHash: string }> {
    // A digest hashed at a cheaper factor than this process uses now — what a
    // previous deployment would have written before the work factor rose.
    // Stubbed and restored at once: the suite's own factor must hold for every
    // hash after this one (it once fell back to the compiled one, sixteen times
    // dearer, for the rest of the run).
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "512");
    const outdated = await hashSecret(PASSWORD);
    // Suite default is 1024 kib; leave that as the "current" factor.
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const user = await createUser({ role: "MANAGER", username: "germain" });
    await db.user.update({ where: { id: user.id }, data: { passwordHash: outdated } });
    return { id: user.id, passwordHash: outdated };
  }

  it("re-stores a digest written at an older factor", async () => {
    const before = await accountStoredAtOldCost();
    expect(needsRehash(before.passwordHash)).toBe(true);

    const upgradedTo = await restorePasswordAtCurrentCost(before.id, before.passwordHash, PASSWORD);
    expect(upgradedTo).toEqual(expect.any(String));

    const after = await db.user.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.passwordHash).toBe(upgradedTo);
    expect(needsRehash(after.passwordHash)).toBe(false);
    expect(await verifySecret(PASSWORD, after.passwordHash)).toBe(true);
  });

  it("does nothing when the digest is already current", async () => {
    const user = await createUser({ role: "MANAGER", username: "curie", password: PASSWORD });
    const { passwordHash } = user;

    expect(await restorePasswordAtCurrentCost(user.id, passwordHash, PASSWORD)).toBeNull();
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.passwordHash).toBe(passwordHash);
  });

  it("leaves a password that changed under it alone", async () => {
    const before = await accountStoredAtOldCost();
    const chosenSince = await hashSecret("something-else-entirely");
    await db.user.update({ where: { id: before.id }, data: { passwordHash: chosenSince } });

    expect(await restorePasswordAtCurrentCost(before.id, before.passwordHash, PASSWORD)).toBeNull();
    const after = await db.user.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.passwordHash).toBe(chosenSince);
  });
});
