import { beforeEach, describe, expect, it } from "vitest";
import {
  PlatformOperatorRefused,
  grantPlatformOperatorAsOwner,
  listPlatformOperatorsAsOwner,
  revokePlatformOperatorAsOwner,
} from "@mtm/database/owner";
import { isPlatformOperator } from "../../src/platform/operators";
import {
  asOwner,
  createManager,
  literal,
  ownerConnectionString,
  resetDatabase,
} from "../support/helpers";

/**
 * Naming who runs the platform: the schema owner's tool, the only writer of
 * `platform_operators`. Granting twice is once; an unknown or inactive
 * account is refused by name.
 */

beforeEach(resetDatabase);

describe("the platform-operator tool", () => {
  it("grants, lists and revokes by handle or address", async () => {
    const manager = await createManager("chief@example.test");
    const owner = ownerConnectionString();
    expect(await grantPlatformOperatorAsOwner(owner, "CHIEF@example.test")).toEqual({
      userId: manager.id,
      alreadyOperator: false,
    });
    expect(await grantPlatformOperatorAsOwner(owner, "chief@example.test")).toMatchObject({
      alreadyOperator: true,
    });
    expect(await isPlatformOperator(manager.id)).toBe(true);
    expect(await listPlatformOperatorsAsOwner(owner)).toEqual([
      expect.objectContaining({ userId: manager.id, email: "chief@example.test" }),
    ]);
    expect(await revokePlatformOperatorAsOwner(owner, "chief@example.test")).toBe(true);
    expect(await revokePlatformOperatorAsOwner(owner, "chief@example.test")).toBe(false);
    expect(await isPlatformOperator(manager.id)).toBe(false);
  });

  it("refuses an unknown account and an inactive one", async () => {
    const owner = ownerConnectionString();
    await expect(grantPlatformOperatorAsOwner(owner, "nobody")).rejects.toBeInstanceOf(
      PlatformOperatorRefused,
    );
    const manager = await createManager("gone@example.test");
    await asOwner(`UPDATE users SET "isActive" = false WHERE id = ${literal(manager.id)}`);
    await expect(grantPlatformOperatorAsOwner(owner, "gone@example.test")).rejects.toBeInstanceOf(
      PlatformOperatorRefused,
    );
  });
});
