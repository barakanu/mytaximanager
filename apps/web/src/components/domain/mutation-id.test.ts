import { describe, expect, it } from "vitest";
import { mutationIdAfter } from "./mutation-id";

/** Mints "id-1", "id-2", … so a test can tell a fresh id from a kept one. */
function minter() {
  let count = 0;
  return () => `id-${++count}`;
}

describe("mutationIdAfter", () => {
  it("mints a fresh id once the server has accepted the entry", () => {
    expect(mutationIdAfter({ ok: true }, "id-0", minter())).toBe("id-1");
  });

  it("keeps the id after a refusal, so the corrected entry is the same entry", () => {
    const mint = minter();
    expect(
      mutationIdAfter({ fieldErrors: { amount: "validation.amountPositive" } }, "a", mint),
    ).toBe("a");
    expect(mutationIdAfter({ errorKey: "errors.INVALID_INPUT" }, "a", mint)).toBe("a");
  });

  it("keeps the id when the answer was lost or the session lapsed, so a retry is recorded once", () => {
    const mint = minter();
    expect(mutationIdAfter({ errorKey: "errors.networkUnavailable" }, "a", mint)).toBe("a");
    expect(mutationIdAfter({ errorKey: "errors.NON_AUTHENTICATED" }, "a", mint)).toBe("a");
    expect(mutationIdAfter({ errorKey: "errors.INTERNAL" }, "a", mint)).toBe("a");
  });

  it("keeps the id before any answer has come back", () => {
    expect(mutationIdAfter({}, "a", minter())).toBe("a");
  });

  it("changes exactly once per accepted entry across a run of submits", () => {
    const mint = minter();
    const answers = [
      { errorKey: "errors.networkUnavailable" },
      { fieldErrors: { date: "validation.dateInFuture" } },
      { ok: true },
      { errorKey: "errors.INTERNAL" },
      { ok: true },
    ];
    const sent: string[] = [];
    let id = "id-0";
    for (const answer of answers) {
      sent.push(id);
      id = mutationIdAfter(answer, id, mint);
    }
    expect(sent).toEqual(["id-0", "id-0", "id-0", "id-1", "id-1"]);
    expect(id).toBe("id-2");
  });
});
