import { afterEach, describe, expect, it, vi } from "vitest";
import {
  conflict,
  credentialCheckBusy,
  invalidInput,
  notAuthorised,
  notFound,
} from "@mtm/domain/errors";
import { describeFailure } from "./failures";

/**
 * One description of a caught error, which a form, a route and the device's
 * queue each shape into their own answer.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe("describeFailure", () => {
  it("hands a service's own verdict on as it is, and logs nothing", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(describeFailure(notFound("expense.one"), "test.failed")).toEqual({
      kind: "refused",
      code: "NOT_FOUND",
      status: 404,
      messageKey: "errors.NOT_FOUND",
      params: { what: "expense.one" },
    });
    expect(describeFailure(notAuthorised(), "test.failed")).toMatchObject({ status: 403 });
    expect(
      describeFailure(invalidInput("x.y", "no", undefined, { field: "z" }), "test.failed"),
    ).toMatchObject({ details: { field: "z" } });
    expect(logged).not.toHaveBeenCalled();
  });

  it("names a busy credential check as busy, and a conflict with its own key", () => {
    expect(describeFailure(credentialCheckBusy(), "test.failed")).toMatchObject({
      kind: "refused",
      status: 503,
      messageKey: "auth.busy",
    });
    expect(describeFailure(conflict("settings.lastManager", "last"), "t")).toMatchObject({
      status: 409,
      messageKey: "settings.lastManager",
    });
  });

  it("names a refusal the database will repeat as a conflict, without the constraint", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = Object.assign(new Error('violates check constraint "ledger_x"'), {
      code: "23514",
    });
    expect(describeFailure(refused, "test.failed")).toEqual({
      kind: "conflict",
      code: "CONFLICT",
      status: 409,
      messageKey: "errors.CONFLICT",
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs anything else once, by the error's name and what the caller adds", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const description = describeFailure(new TypeError("SELECT secret"), "sync.apply.failed", {
      clientMutationId: "m-1",
    });
    expect(description).toEqual({
      kind: "unexpected",
      code: "INTERNAL",
      status: 500,
      messageKey: "errors.INTERNAL",
    });
    expect(logged).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logged.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({
      level: "error",
      event: "sync.apply.failed",
      clientMutationId: "m-1",
      error: "TypeError",
    });
    expect(String(logged.mock.calls[0]?.[0])).not.toContain("SELECT");
  });

  it("never returns a stack, a SQL fragment or a path to the client", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = new Error('relation "ledger_entries" does not exist');
    error.stack = 'Error: relation "ledger_entries"\n    at /app/src/write.ts:42:7';
    const description = describeFailure(error, "ledger.write.failed");
    const serialised = JSON.stringify(description);
    expect(description).toEqual({
      kind: "unexpected",
      code: "INTERNAL",
      status: 500,
      messageKey: "errors.INTERNAL",
    });
    expect(serialised).not.toMatch(/ledger_entries|write\.ts|relation|stack/i);
    expect(String(logged.mock.calls[0]?.[0])).not.toContain("ledger_entries");
  });
});
