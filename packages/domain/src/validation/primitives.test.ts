import { describe, expect, it } from "vitest";
import { fieldMessageKeys } from "./primitives";
import { revenueInputSchema } from "./money";
import { MOTORCYCLE } from "../test/ids";

describe("fieldMessageKeys", () => {
  it("keeps the first key per field", () => {
    const parsed = revenueInputSchema.safeParse({
      clientMutationId: "not-a-uuid",
      motorcycleId: MOTORCYCLE,
      date: "nope",
      amount: -1,
      type: "FULL_DAY",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const keys = fieldMessageKeys(parsed.error);
      expect(keys.clientMutationId).toBe("validation.syncIdInvalid");
      expect(keys.date).toBe("validation.dateFormat");
    }
  });
});
