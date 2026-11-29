import { afterEach, describe, expect, it, vi } from "vitest";
import { notAuthenticated } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import type { SignedInUser } from "@/lib/session";

/**
 * The password asked for again before an irreversible act, as the actions see
 * it: typed, remembered for a few minutes, or refused on its own field.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  confirmPassword: vi.fn(),
  // The real rule, restated: five minutes after the stamp.
  isRecentlyReauthenticated: (at: Date | null) =>
    at !== null && Date.now() - at.getTime() < 5 * 60 * 1000,
}));

const { changesSignInIdentifier, requireRecentPassword } = await import("./reauth");

const manager = (reauthenticatedAt: Date | null): SignedInUser =>
  ({
    id: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    username: "lovelace",
    email: null,
    name: "Ada Lovelace",
    role: "MANAGER",
    locale: "fr",
    hasPin: false,
    mustChangePassword: false,
    hasTemporaryPassword: false,
    reauthenticatedAt,
  }) as SignedInUser;

function form(fields: Record<string, string> = {}): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

afterEach(() => {
  vi.resetAllMocks();
});

describe("requireRecentPassword", () => {
  it("asks for the password when none was typed and none was confirmed", async () => {
    expect(await requireRecentPassword(manager(null), form())).toEqual({
      fieldErrors: { currentPassword: "auth.reauthRequired" },
    });
    expect(services.confirmPassword).not.toHaveBeenCalled();
  });

  it("lets the act through within the window after a confirmation", async () => {
    const minuteAgo = new Date(Date.now() - 60_000);
    expect(await requireRecentPassword(manager(minuteAgo), form())).toBeNull();
  });

  it("asks again once the window has closed", async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    expect(await requireRecentPassword(manager(hourAgo), form())).toMatchObject({
      fieldErrors: { currentPassword: "auth.reauthRequired" },
    });
  });

  it("checks a typed password on this session, as typed", async () => {
    vi.mocked(services.confirmPassword).mockResolvedValue({ ok: true, until: new Date() });
    const user = manager(null);

    expect(await requireRecentPassword(user, form({ currentPassword: " spaced " }))).toBeNull();
    expect(services.confirmPassword).toHaveBeenCalledWith(user, user.sessionId, " spaced ");
  });

  it("checks a typed password even inside the window, rather than ignoring it", async () => {
    vi.mocked(services.confirmPassword).mockResolvedValue({
      ok: false,
      messageKey: "auth.currentPasswordIncorrect",
    });
    const result = await requireRecentPassword(
      manager(new Date()),
      form({ currentPassword: "guess" }),
    );
    expect(result).toEqual({ fieldErrors: { currentPassword: "auth.currentPasswordIncorrect" } });
  });

  it("puts a throttled check on the field, with the minutes to wait", async () => {
    vi.mocked(services.confirmPassword).mockResolvedValue({
      ok: false,
      messageKey: "auth.tooManyAttempts",
      params: { minutes: 12 },
    });
    expect(await requireRecentPassword(manager(null), form({ currentPassword: "x" }))).toEqual({
      fieldErrors: { currentPassword: "auth.tooManyAttempts" },
      params: { minutes: 12 },
    });
  });

  it("puts a session closed during the check on the field too", async () => {
    vi.mocked(services.confirmPassword).mockRejectedValue(notAuthenticated());
    expect(await requireRecentPassword(manager(null), form({ currentPassword: "x" }))).toEqual({
      fieldErrors: { currentPassword: "errors.NON_AUTHENTICATED" },
    });
  });
});

describe("changesSignInIdentifier", () => {
  const current = { username: "lovelace", email: "ada@example.com" };

  it("is false for the same identifiers, however they are typed", () => {
    expect(
      changesSignInIdentifier(current, { username: " Lovelace ", email: "ADA@example.com" }),
    ).toBe(false);
  });

  it("is true for a new handle, a new address, or one taken away", () => {
    expect(changesSignInIdentifier(current, { username: "byron", email: "ada@example.com" })).toBe(
      true,
    );
    expect(changesSignInIdentifier(current, { username: "lovelace", email: "a@example.com" })).toBe(
      true,
    );
    expect(changesSignInIdentifier(current, { username: "lovelace", email: null })).toBe(true);
    expect(
      changesSignInIdentifier(
        { username: "lovelace", email: null },
        { username: "lovelace", email: "" },
      ),
    ).toBe(false);
  });
});
