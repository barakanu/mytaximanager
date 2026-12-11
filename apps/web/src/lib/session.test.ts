import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as services from "@mtm/services";

/**
 * The session as the framework sees it: which cookie, set how, and where a
 * visitor who may not pass is sent.
 *
 * `cookies()` is replaced with a store that records what was set and deleted,
 * and the services with their boundary. `cache` from React is a no-op outside
 * a render, so each call reads the store afresh.
 */

vi.mock("react", () => ({ cache: <T>(fn: T) => fn }));
vi.mock("@mtm/services", () => ({
  closeSession: vi.fn(),
  openSession: vi.fn(),
  resolveSession: vi.fn(),
  switchSessionFleet: vi.fn(),
}));

interface SetCall {
  readonly name: string;
  readonly value: string;
  readonly options: Record<string, unknown>;
}

const jar = new Map<string, string>();
const sets: SetCall[] = [];
const deletes: Record<string, unknown>[] = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      sets.push({ name, value, options });
      jar.set(name, value);
    },
    delete: (options: string | { name: string }) => {
      const entry = typeof options === "string" ? { name: options } : options;
      deletes.push(entry);
      jar.delete(entry.name);
    },
  }),
}));

const session = await import("./session");

type Account = NonNullable<Awaited<ReturnType<typeof services.resolveSession>>>;

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    username: "lovelace",
    email: null,
    name: "Ada Lovelace",
    fleetId: "00000000-0000-7000-8000-000000000001",
    role: "MANAGER",
    locale: "fr",
    hasPin: false,
    mustChangePassword: false,
    hasTemporaryPassword: false,
    ...overrides,
  } as Account;
}

/** Where a thrown `redirect()` was sending the visitor. */
async function redirectedTo(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw error;
    return digest.split(";")[2] ?? null;
  }
}

beforeEach(() => {
  vi.stubEnv("COOKIE_SECURE", "true");
  vi.mocked(services.openSession).mockResolvedValue({
    token: "fresh-token",
    expiresAt: new Date("2026-12-01T00:00:00Z"),
  });
});

afterEach(() => {
  jar.clear();
  sets.length = 0;
  deletes.length = 0;
  vi.resetAllMocks();
});

describe("cookieIsSecure and cookieName", () => {
  it("prefixes a Secure cookie with __Host-, so no sibling host can set or shadow it", () => {
    expect(session.cookieName("mtm_session")).toBe("__Host-mtm_session");
  });

  it("keeps the bare name on a plain-http development server, which cannot use the prefix", () => {
    vi.stubEnv("COOKIE_SECURE", "");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3010");
    expect(session.cookieIsSecure()).toBe(false);
    expect(session.cookieName("mtm_session")).toBe("mtm_session");
  });

  it("is Secure in production and behind an https APP_URL, and obeys an explicit override", () => {
    vi.stubEnv("COOKIE_SECURE", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(session.cookieIsSecure()).toBe(true);

    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_URL", "https://fleet.example.com");
    expect(session.cookieIsSecure()).toBe(true);

    vi.stubEnv("COOKIE_SECURE", "0");
    expect(session.cookieIsSecure()).toBe(false);
  });
});

describe("openSession", () => {
  it("sets an httpOnly, Secure, Lax cookie for the whole site", async () => {
    await session.openSession("user-1", { userAgent: "Firefox" });

    expect(services.openSession).toHaveBeenCalledWith("user-1", { userAgent: "Firefox" });
    const set = sets.find((call) => call.name === "__Host-mtm_session");
    expect(set?.value).toBe("fresh-token");
    expect(set?.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    expect(set?.options).not.toHaveProperty("domain");
  });

  it("closes the session this browser already held before opening another", async () => {
    jar.set("__Host-mtm_session", "old-token");

    await session.openSession("user-2");

    expect(services.closeSession).toHaveBeenCalledWith("old-token");
    expect(jar.get("__Host-mtm_session")).toBe("fresh-token");
  });

  it("drops a cookie left under the name used before the prefix", async () => {
    jar.set("mtm_session", "legacy-token");

    await session.openSession("user-1");

    expect(jar.has("mtm_session")).toBe(false);
    // Never read, so never trusted: an old cookie just means signed out.
    expect(services.closeSession).not.toHaveBeenCalledWith("legacy-token");
  });
});

describe("closeSession", () => {
  it("removes the stored session and deletes the cookie with its Secure attributes", async () => {
    jar.set("__Host-mtm_session", "token");

    await session.closeSession();

    expect(services.closeSession).toHaveBeenCalledWith("token");
    expect(jar.has("__Host-mtm_session")).toBe(false);
    // A deletion of a __Host- cookie that is not itself Secure is ignored by the browser.
    expect(deletes).toContainEqual(
      expect.objectContaining({ name: "__Host-mtm_session", secure: true, path: "/" }),
    );
  });

  it("does nothing to the store when there was no cookie", async () => {
    await session.closeSession();
    expect(services.closeSession).not.toHaveBeenCalled();
  });

  it("deletes the cookie even when the stored session could not be closed", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.closeSession).mockRejectedValueOnce(new Error("database unavailable"));

    await expect(session.closeSession()).rejects.toThrow("database unavailable");
    expect(jar.has("__Host-mtm_session")).toBe(false);
  });
});

describe("reading the session", () => {
  it("reads nobody without a cookie, and never asks the database", async () => {
    expect(await session.readCurrentUser()).toBeNull();
    expect(services.resolveSession).not.toHaveBeenCalled();
  });

  it("ignores a cookie under the old, unprefixed name", async () => {
    jar.set("mtm_session", "legacy-token");
    expect(await session.readSignedInSession()).toBeNull();
    expect(services.resolveSession).not.toHaveBeenCalled();
  });

  it("reads a session opened with a temporary password as no usable user", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account({ mustChangePassword: true }));

    expect(await session.readSignedInSession()).toMatchObject({ mustChangePassword: true });
    expect(await session.readCurrentUser()).toBeNull();
  });
});

describe("requireUser, requireManagerPage, requirePendingPasswordChange", () => {
  it("sends a visitor with no session to sign-in", async () => {
    expect(await redirectedTo(() => session.requireUser())).toBe("/sign-in");
    expect(await redirectedTo(() => session.requirePendingPasswordChange())).toBe("/sign-in");
  });

  it("sends a session that still owes a password to the change-password screen, from anywhere", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account({ mustChangePassword: true }));

    expect(await redirectedTo(() => session.requireUser())).toBe("/change-password");
    expect(await redirectedTo(() => session.requireManagerPage("/fleet"))).toBe("/change-password");
    expect(await redirectedTo(() => session.requirePendingPasswordChange())).toBeNull();
  });

  it("lets the manager through, and sends a settled session away from change-password", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account());

    await expect(session.requireManagerPage("/fleet")).resolves.toMatchObject({ role: "MANAGER" });
    expect(await redirectedTo(() => session.requirePendingPasswordChange())).toBe("/");
  });

  it("sends a partner away from a manager's page to the screen it belongs to", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account({ role: "PARTNER" }));

    expect(await redirectedTo(() => session.requireManagerPage("/expenses"))).toBe("/expenses");
    expect(await redirectedTo(() => session.requireManagerPage("/settings"))).toBe("/settings");
  });

  it("guards a manager's page as it guards everything else first", async () => {
    // No session, or one that owes a password: the fallback is never reached.
    expect(await redirectedTo(() => session.requireManagerPage("/expenses"))).toBe("/sign-in");
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account({ mustChangePassword: true }));
    expect(await redirectedTo(() => session.requireManagerPage("/expenses"))).toBe(
      "/change-password",
    );
  });

  it("lets both manager roles through a manager's page", async () => {
    jar.set("__Host-mtm_session", "token");
    vi.mocked(services.resolveSession).mockResolvedValue(account());
    await expect(session.requireManagerPage("/debts")).resolves.toMatchObject({ role: "MANAGER" });
    vi.mocked(services.resolveSession).mockResolvedValue(account({ role: "MANAGER_PARTNER" }));
    await expect(session.requireManagerPage("/debts")).resolves.toMatchObject({
      role: "MANAGER_PARTNER",
    });
  });
});
