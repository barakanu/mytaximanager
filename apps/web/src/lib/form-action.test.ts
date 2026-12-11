import { afterEach, describe, expect, it, vi } from "vitest";
import type * as services from "@mtm/services";
import { redirect } from "next/navigation";
import { conflict, credentialCheckBusy, invalidInput, notFound } from "@mtm/domain/errors";
import { voidInputSchema } from "@mtm/domain/validation";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper, which `failure` adapts: the answers below are its.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
}));
vi.mock("@/lib/session", () => ({
  isFormAnswer: (value: object) => "errorKey" in value,
}));

const { revalidatePath } = await import("next/cache");
const { afterCreate, failure, formRefusal, redirectIfFromSetup, revalidateEverything, voidEntry } =
  await import("./form-action");

const ID = "0192f1d8-3c4b-7a5e-9f00-112233445566";
const MANAGER = { id: ID, role: "MANAGER" } as never;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

/** Where a thrown `redirect()` was sending the visitor, or what was returned. */
function outcome(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw error;
    return { redirect: digest.split(";")[2] };
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("failure", () => {
  it("answers a service's own verdict with its key and arguments", () => {
    expect(failure(notFound("expense.one"), "test.failed")).toEqual({
      errorKey: "errors.NOT_FOUND",
      params: { what: "expense.one" },
    });
    expect(failure(conflict("settings.lastManager", "last"), "test.failed")).toEqual({
      errorKey: "settings.lastManager",
    });
  });

  it("names a busy credential check as busy, never as a wrong password", () => {
    expect(failure(credentialCheckBusy(), "test.failed")).toEqual({ errorKey: "auth.busy" });
  });

  it("logs anything else by name only and answers it as unexpected", () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(failure(new TypeError("SELECT secret FROM users"), "test.failed")).toEqual({
      errorKey: "errors.INTERNAL",
    });
    // One line from `log`: dated and levelled, the event named, the error by
    // class — and nothing of the statement that failed.
    const line = JSON.parse(String(written.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(Object.keys(line).slice(0, 3)).toEqual(["at", "level", "event"]);
    expect(line).toMatchObject({ level: "error", event: "test.failed", error: "TypeError" });
    expect(String(written.mock.calls[0]?.[0])).not.toContain("SELECT");
  });

  it("names a refusal the database will repeat as a conflict, not as unexpected", () => {
    const refused = Object.assign(new Error('violates check constraint "x"'), { code: "23514" });
    expect(failure(refused, "test.failed")).toEqual({ errorKey: "errors.CONFLICT" });
  });

  it("puts a refusal that names its field beside that field", () => {
    const early = invalidInput("validation.notInTheFuture", "future", {
      field: "leftOn",
      day: "2026-09-26",
    });
    expect(failure(early, "test.failed")).toEqual({
      fieldErrors: { leftOn: "validation.notInTheFuture" },
      params: { day: "2026-09-26" },
    });
  });

  it("rethrows the framework's redirect instead of swallowing it", () => {
    let thrown: unknown;
    try {
      redirect("/sign-in");
    } catch (error) {
      thrown = error;
    }
    expect(() => failure(thrown, "test.failed")).toThrow(thrown as Error);
  });
});

describe("formRefusal", () => {
  it("puts each key beside its field", () => {
    const parsed = voidInputSchema.safeParse({ id: ID, reason: "  " });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(formRefusal(parsed.error)).toEqual({ fieldErrors: { reason: "common.requiredField" } });
  });

  it("says on the form what no field would show: a hidden id", () => {
    const parsed = voidInputSchema.safeParse({ id: "42", reason: "  " });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(formRefusal(parsed.error)).toEqual({
      errorKey: "errors.INVALID_INPUT",
      fieldErrors: { reason: "common.requiredField" },
    });
  });
});

describe("revalidateEverything", () => {
  it("refreshes every screen, because every screen reads the same journal", () => {
    revalidateEverything();
    expect(vi.mocked(revalidatePath)).toHaveBeenCalledWith("/", "layout");
  });
});

describe("redirectIfFromSetup", () => {
  it("returns to getting started when the form says so", () => {
    expect(outcome(() => redirectIfFromSetup(form({ from: "setup" })))).toEqual({
      redirect: "/settings/setup",
    });
    expect(redirectIfFromSetup(form({}))).toBeUndefined();
  });
});

describe("afterCreate", () => {
  it("opens a record whose next facts are recorded on its own page", () => {
    expect(outcome(() => afterCreate("motorcycle", { id: ID }))).toEqual({
      redirect: `/fleet/${ID}`,
    });
    expect(outcome(() => afterCreate("driver", { id: ID }))).toEqual({
      redirect: `/drivers/${ID}`,
    });
    expect(outcome(() => afterCreate("logEntry", { id: ID }))).toEqual({
      redirect: `/logbook/${ID}`,
    });
  });

  it("goes back to the list a task or an account now sits in", () => {
    expect(outcome(() => afterCreate("task"))).toEqual({ redirect: "/tasks" });
    expect(outcome(() => afterCreate("account"))).toEqual({ redirect: "/settings/accounts" });
  });

  it("keeps a money form open for the next entry", () => {
    for (const kind of ["contribution", "payout", "adjustment", "sale"] as const) {
      expect(afterCreate(kind)).toEqual({ ok: true });
    }
  });
});

describe("voidEntry", () => {
  const write = vi.fn(async () => undefined);
  const as = (answer: object) => voidEntry("test.void.failed", async () => answer as never, write);

  it("answers whoever may not void it, before reading anything", async () => {
    const refused = { errorKey: "errors.NOT_AUTHORISED" };
    expect(await as(refused)({}, form({ id: ID, reason: "typo" }))).toBe(refused);
    expect(write).not.toHaveBeenCalled();
  });

  it("voids nothing without a reason", async () => {
    expect(await as(MANAGER)({}, form({ id: ID }))).toEqual({
      fieldErrors: { reason: "common.requiredField" },
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("hands the writer the record, the reason and who voids it, then refreshes", async () => {
    expect(await as(MANAGER)({}, form({ id: ID, reason: " typo " }))).toEqual({ ok: true });
    expect(write).toHaveBeenCalledWith({ id: ID, reason: "typo" }, MANAGER);
    expect(vi.mocked(revalidatePath)).toHaveBeenCalled();
  });

  it("answers the writer's refusal on the form", async () => {
    write.mockRejectedValueOnce(conflict("ledger.alreadyVoided", "voided"));
    expect(await as(MANAGER)({}, form({ id: ID, reason: "typo" }))).toEqual({
      errorKey: "ledger.alreadyVoided",
    });
  });
});
