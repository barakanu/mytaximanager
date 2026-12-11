import { describe, expect, it } from "vitest";
import {
  AppError,
  DomainRefusal,
  assertSameMutation,
  credentialCheckBusy,
  errorName,
  invalidInput,
  notAuthenticated,
  notAuthorised,
  notFound,
  refusedInput,
  tooManyRequests,
} from "./errors";

describe("DomainRefusal", () => {
  it("hands a service its own key and arguments as invalid input", () => {
    const refusal = new DomainRefusal(
      "validation.shortfallNeedsReason",
      "Revenue is below the 6000 target; a reason is required",
      { target: 6000 },
    );
    const answer = refusedInput(refusal);
    expect(answer).toBeInstanceOf(AppError);
    expect(answer.status).toBe(422);
    expect(answer.toResponseBody()).toEqual({
      code: "INVALID_INPUT",
      messageKey: "validation.shortfallNeedsReason",
      params: { target: 6000 },
    });
  });

  it("logs as one class whichever rule refused", () => {
    expect(errorName(new DomainRefusal("validation.dateFormat", "Invalid business day"))).toBe(
      "DomainRefusal",
    );
  });
});

describe("AppError", () => {
  /**
   * The body is what the device acts on and what a form translates: a stable
   * code and a catalogue key. The message is for the log, and stays there.
   */
  it("answers with a code and a catalogue key, never the message", () => {
    const error = notFound("expense.one");
    expect(error.status).toBe(404);
    expect(error.toResponseBody()).toEqual({
      code: "NOT_FOUND",
      messageKey: "errors.NOT_FOUND",
      params: { what: "expense.one" },
    });
    expect(JSON.stringify(error.toResponseBody())).not.toContain(error.message);
  });

  it("names params and details only when it has them", () => {
    expect(notAuthorised().toResponseBody()).toEqual({
      code: "NOT_AUTHORISED",
      messageKey: "errors.NOT_AUTHORISED",
    });
    expect(notAuthenticated().toResponseBody()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
    expect(
      invalidInput(
        "validation.futureDate",
        "2026-09-08 is after 2026-09-07",
        { day: "2026-09-08" },
        { field: "date" },
      ).toResponseBody(),
    ).toEqual({
      code: "INVALID_INPUT",
      messageKey: "validation.futureDate",
      params: { day: "2026-09-08" },
      details: { field: "date" },
    });
  });
});

describe("errorName", () => {
  it("logs a class name rather than a message that might contain SQL", () => {
    expect(errorName(new TypeError("select * from secrets"))).toBe("TypeError");
    expect(errorName("not an error")).toBe("Unknown");
  });
});

describe("assertSameMutation", () => {
  it("accepts the same figures, a stored date compared as a business day", () => {
    expect(() =>
      assertSameMutation(
        { amount: 6000, date: new Date("2026-09-07T00:00:00.000Z"), account: "CASH" },
        { amount: 6000, date: "2026-09-07", account: "CASH" },
      ),
    ).not.toThrow();
  });

  it("treats a missing value and null as the same absence", () => {
    expect(() =>
      assertSameMutation({ motorcycleId: null }, { motorcycleId: undefined }),
    ).not.toThrow();
    expect(() => assertSameMutation({}, { motorcycleId: null })).not.toThrow();
  });

  it("refuses a different figure under the same id", () => {
    expect(() => assertSameMutation({ amount: 6000 }, { amount: 5000 })).toThrow(
      expect.objectContaining({ code: "CONFLICT", messageKey: "sync.mutationReused" }),
    );
    expect(() =>
      assertSameMutation({ date: new Date("2026-09-07T00:00:00.000Z") }, { date: "2026-09-08" }),
    ).toThrow(expect.objectContaining({ messageKey: "sync.mutationReused" }));
  });

  it("refuses a stored fact the retry leaves out, whichever side names it", () => {
    // An advance's account lives on its ledger line: a retry that no longer
    // names one is not the advance that was paid out of the cash box.
    expect(() => assertSameMutation({ account: "CASH" }, { account: undefined })).toThrow(
      expect.objectContaining({ messageKey: "sync.mutationReused" }),
    );
    expect(() => assertSameMutation({}, { foreignAmount: 15_000 })).toThrow(
      expect.objectContaining({ messageKey: "sync.mutationReused" }),
    );
  });
});

describe("answers that mean 'later'", () => {
  // A device keeps what it sent on a 429 or a 5xx and tries again; anything
  // else in the 4xx range it drops. Both of these must stay on the keep side.
  it("says a spent throttle is a 429 with its own sentence", () => {
    const error = tooManyRequests("auth.tooManyAttempts", "Too many attempts", { minutes: 3 });
    expect(error.status).toBe(429);
    expect(error.toResponseBody()).toEqual({
      code: "CONFLICT",
      messageKey: "auth.tooManyAttempts",
      params: { minutes: 3 },
    });
  });

  it("says a credential check turned away is busy, not wrong", () => {
    const error = credentialCheckBusy();
    expect(error.status).toBe(503);
    expect(error.messageKey).toBe("auth.busy");
  });
});
