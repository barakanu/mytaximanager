import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as observability from "@mtm/platform/observability";
import type * as services from "@mtm/services";
import type { SignedInUser } from "@/lib/session";
import { openSession, readCurrentUser, readSignedInSession } from "@/lib/session";
import { readMfaPendingToken } from "@/lib/mfa-pending";
import { signedIn } from "@/test/accounts";

/**
 * Who may call every route handler, proven — the routes' half of what
 * `app/actions/authorization.test.ts` proves for the server actions.
 *
 * One row per exported handler: who may call it, a request it accepts, and the
 * service it ends in. Each is sent by nobody, a partner, a manager and a
 * managing partner, and must end refused with the application's own answer or
 * in its service, with the signed-in account as the actor wherever the service
 * takes one. A session that still owes a password reaches a handler as nobody
 * (`readCurrentUser`, proven in `lib/session.test.ts`).
 *
 * Each route's own test proves the rest: its input refusals, its body, the
 * service's refusals passed through. A new handler with no row, or a route
 * file this test does not import, fails the first two tests.
 */

const { SERVICES } = vi.hoisted(() => ({
  // Every function of `@mtm/services` a handler calls, faked.
  SERVICES: [
    "applySyncBatch",
    "beginTotpEnrollment",
    "beginWebAuthnAuthentication",
    "beginWebAuthnRegistration",
    "beginWebAuthnStepUp",
    "calendarBounds",
    "closingPreview",
    "confirmUpload",
    "currentBusinessDay",
    "exportPersonalData",
    "finishTotpAuthentication",
    "finishTotpEnrollment",
    "finishTotpStepUp",
    "finishWebAuthnAuthentication",
    "finishWebAuthnRegistration",
    "finishWebAuthnStepUp",
    "isStorageConfigured",
    "listAttachmentsFor",
    "publicVapidKey",
    "readiness",
    "recordExport",
    "recordPageView",
    "removeAttachment",
    "removePushSubscription",
    "requestUpload",
    "savePushSubscription",
    "streamCsv",
    "touchTrustedDeviceMfa",
    "viewUrl",
  ] as const,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "vitest" }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/session", () => ({
  readCurrentUser: vi.fn(),
  readSignedInSession: vi.fn(),
  openSession: vi.fn(),
}));
vi.mock("@/lib/mfa-pending", () => ({
  readMfaPendingToken: vi.fn(),
  clearMfaPendingToken: vi.fn(),
  writeMfaPendingToken: vi.fn(),
}));
vi.mock("@/lib/device", () => ({
  readDeviceToken: vi.fn(async () => "device-token"),
}));
vi.mock("@mtm/platform/observability", async (importOriginal) => ({
  ...(await importOriginal<typeof observability>()),
  trackEvent: vi.fn(),
}));
vi.mock("@mtm/services", async (importOriginal) => {
  const actual = await importOriginal<typeof services>();
  return {
    // The real mapper and the export's own rules: pure, and part of the answer.
    describeFailure: actual.describeFailure,
    clampExportRange: actual.clampExportRange,
    csvFileName: actual.csvFileName,
    isDataset: actual.isDataset,
    ...Object.fromEntries(SERVICES.map((name) => [name, vi.fn()])),
  };
});

const fakes = (await import("@mtm/services")) as unknown as Record<
  (typeof SERVICES)[number],
  Mock<(...args: unknown[]) => unknown>
>;
const { trackEvent } = await import("@mtm/platform/observability");

type Handler = (request: Request, context: { params: Promise<object> }) => Promise<Response>;

/** Every route module, by its folder under `app/api`. */
const ROUTES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  attachments: await import("./attachments/route"),
  "attachments/[id]": await import("./attachments/[id]/route"),
  "attachments/[id]/open": await import("./attachments/[id]/open/route"),
  "closing/preview": await import("./closing/preview/route"),
  "export/[dataset]": await import("./export/[dataset]/route"),
  health: await import("./health/route"),
  "health/live": await import("./health/live/route"),
  "page-view": await import("./page-view/route"),
  "privacy/export": await import("./privacy/export/route"),
  push: await import("./push/route"),
  sync: await import("./sync/route"),
  "totp/assert": await import("./totp/assert/route"),
  "totp/enroll/begin": await import("./totp/enroll/begin/route"),
  "totp/enroll/verify": await import("./totp/enroll/verify/route"),
  "totp/step-up": await import("./totp/step-up/route"),
  "webauthn/assert/options": await import("./webauthn/assert/options/route"),
  "webauthn/assert/verify": await import("./webauthn/assert/verify/route"),
  "webauthn/register/options": await import("./webauthn/register/options/route"),
  "webauthn/register/verify": await import("./webauthn/register/verify/route"),
  "webauthn/step-up/options": await import("./webauthn/step-up/options/route"),
  "webauthn/step-up/verify": await import("./webauthn/step-up/verify/route"),
};

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

const HANDLERS: Readonly<Record<string, Handler>> = Object.fromEntries(
  Object.entries(ROUTES).flatMap(([route, module]) =>
    Object.entries(module)
      .filter(([name]) => METHODS.includes(name))
      .map(([method, handler]) => [`${method} /api/${route}`, handler as Handler]),
  ),
);

// ------------------------------------------------------------------- The table

const ID = "55555555-5555-4555-8555-555555555555";
const MUTATION = "77777777-7777-4777-8777-777777777777";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-token";

interface Row {
  /**
   * - `anyone`: a probe, and the key a browser subscribes with.
   * - `signed in`: any account; the service decides what a partner may see.
   * - `manager`: a manager or a managing partner, refused 403 to a partner.
   */
  readonly who: "anyone" | "signed in" | "manager";
  /** What the request carries beyond its method: a query, a JSON body, a path parameter. */
  readonly query?: string;
  readonly body?: unknown;
  readonly params?: Readonly<Record<string, string>>;
  /** The service it ends in; `trackEvent` for the one that only counts. */
  readonly calls: (typeof SERVICES)[number] | "trackEvent" | null;
  /** The service is handed the signed-in account, to refuse or narrow by. */
  readonly actor: boolean;
  /** Answers nobody signed in with this status instead of the 401. */
  readonly signedOut?: number;
}

const ROWS: Readonly<Record<string, Row>> = {
  "GET /api/attachments": {
    who: "signed in",
    query: `expenseId=${ID}`,
    calls: "listAttachmentsFor",
    actor: true,
  },
  "POST /api/attachments": {
    who: "signed in",
    body: { intent: "ticket", contentType: "image/jpeg", sizeBytes: 120_000 },
    calls: "requestUpload",
    actor: true,
  },
  "GET /api/attachments/[id]": {
    who: "signed in",
    params: { id: ID },
    calls: "viewUrl",
    actor: true,
  },
  "DELETE /api/attachments/[id]": {
    who: "signed in",
    params: { id: ID },
    calls: "removeAttachment",
    actor: true,
  },
  // Opened from a link in a page, so a lapsed session goes to sign-in, not to JSON.
  "GET /api/attachments/[id]/open": {
    who: "signed in",
    params: { id: ID },
    calls: "viewUrl",
    actor: true,
    signedOut: 303,
  },
  "GET /api/closing/preview": {
    who: "manager",
    query: "through=2026-09-20",
    calls: "closingPreview",
    actor: true,
  },
  // Open to anyone signed in: partners read every figure on every screen.
  "GET /api/export/[dataset]": {
    who: "signed in",
    params: { dataset: "journal" },
    calls: "streamCsv",
    actor: false,
  },
  "GET /api/health": { who: "anyone", calls: "readiness", actor: false },
  "GET /api/health/live": { who: "anyone", calls: null, actor: false },
  "POST /api/page-view": {
    who: "signed in",
    body: { path: "/today" },
    calls: "trackEvent",
    actor: false,
  },
  // A partner's own package; another person's is refused 403 by its own test.
  "GET /api/privacy/export": {
    who: "signed in",
    query: "kind=user&id=self",
    calls: "exportPersonalData",
    actor: true,
  },
  "GET /api/push": { who: "anyone", calls: "publicVapidKey", actor: false },
  "POST /api/push": {
    who: "signed in",
    body: { endpoint: ENDPOINT, keys: { p256dh: "key", auth: "secret" } },
    calls: "savePushSubscription",
    actor: true,
  },
  "DELETE /api/push": {
    who: "signed in",
    body: { endpoint: ENDPOINT },
    calls: "removePushSubscription",
    actor: true,
  },
  "POST /api/sync": {
    who: "manager",
    body: {
      operations: [
        {
          kind: "expense",
          payload: {
            clientMutationId: MUTATION,
            date: "2026-09-20",
            category: "FUEL",
            amount: 2500,
            account: "CASH",
            description: "Fuel",
          },
        },
      ],
    },
    calls: "applySyncBatch",
    actor: true,
  },
  // Passkey enrollment: a signed-in session (including one that still owes a
  // passkey). A temporary password is refused here, not at `readCurrentUser`.
  "POST /api/webauthn/register/options": {
    who: "signed in",
    calls: "beginWebAuthnRegistration",
    actor: true,
  },
  "POST /api/webauthn/register/verify": {
    who: "signed in",
    body: {
      challengeId: "challenge",
      response: { id: "cred", type: "public-key", response: {} },
    },
    calls: "finishWebAuthnRegistration",
    actor: true,
  },
  // Assertion after password: the MFA-pending cookie, not a session.
  "POST /api/webauthn/assert/options": {
    who: "anyone",
    calls: "beginWebAuthnAuthentication",
    actor: false,
  },
  "POST /api/webauthn/assert/verify": {
    who: "anyone",
    body: {
      challengeId: "challenge",
      response: { id: "cred", type: "public-key", response: {} },
    },
    calls: "finishWebAuthnAuthentication",
    actor: false,
  },
  // TOTP: same session rules as passkey enrollment; assert uses MFA-pending.
  "POST /api/totp/enroll/begin": {
    who: "signed in",
    calls: "beginTotpEnrollment",
    actor: true,
  },
  "POST /api/totp/enroll/verify": {
    who: "signed in",
    body: { code: "123456" },
    calls: "finishTotpEnrollment",
    actor: true,
  },
  "POST /api/totp/assert": {
    who: "anyone",
    body: { code: "123456" },
    calls: "finishTotpAuthentication",
    actor: false,
  },
  // Step-up on an open session: stamps reauth, does not open a session.
  "POST /api/webauthn/step-up/options": {
    who: "signed in",
    calls: "beginWebAuthnStepUp",
    actor: true,
  },
  "POST /api/webauthn/step-up/verify": {
    who: "signed in",
    body: {
      challengeId: "challenge",
      response: { id: "cred", type: "public-key", response: {} },
    },
    calls: "finishWebAuthnStepUp",
    actor: true,
  },
  "POST /api/totp/step-up": {
    who: "signed in",
    body: { code: "123456" },
    calls: "finishTotpStepUp",
    actor: true,
  },
};

const SESSIONS: ReadonlyArray<readonly [string, SignedInUser | null]> = [
  ["nobody", null],
  ["a partner", signedIn("PARTNER")],
  ["a manager", signedIn("MANAGER")],
  ["a managing partner", signedIn("MANAGER_PARTNER")],
];

/** The status a caller is refused with, or null when the handler must reach its service. */
function refusal(row: Row, user: SignedInUser | null): number | null {
  if (row.who === "anyone") return null;
  if (user === null) return row.signedOut ?? 401;
  return row.who === "manager" && user.role === "PARTNER" ? 403 : null;
}

function send(key: string, row: Row): Promise<Response> {
  const handler = HANDLERS[key];
  if (!handler) throw new Error(`${key} is not exported`);
  const [method, path] = key.split(" ") as [string, string];
  const url = `http://127.0.0.1${Object.entries(row.params ?? {}).reduce(
    (built, [name, value]) => built.replace(`[${name}]`, value),
    path,
  )}${row.query ? `?${row.query}` : ""}`;
  const request = new Request(url, {
    method,
    ...(row.body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(row.body) }),
  });
  return handler(request, { params: Promise.resolve(row.params ?? {}) });
}

async function* noRows(): AsyncGenerator<string> {
  yield "date\r\n";
}

beforeEach(() => {
  fakes.isStorageConfigured.mockReturnValue(true);
  fakes.viewUrl.mockResolvedValue("https://files.example.com/signed");
  fakes.currentBusinessDay.mockResolvedValue("2026-09-26");
  fakes.calendarBounds.mockResolvedValue({ start: "2026-01-05", today: "2026-09-26" });
  fakes.streamCsv.mockImplementation(noRows);
  fakes.readiness.mockResolvedValue({ ok: true, stuckObjectDeletions: 0 });
  fakes.publicVapidKey.mockReturnValue("public-key");
  fakes.exportPersonalData.mockResolvedValue({ fileName: "export.json", content: "{}" });
  fakes.applySyncBatch.mockResolvedValue([]);
  fakes.listAttachmentsFor.mockResolvedValue([]);
  fakes.requestUpload.mockResolvedValue({ uploadUrl: "https://files.example.com/put" });
  fakes.closingPreview.mockResolvedValue({});
  fakes.beginWebAuthnRegistration.mockResolvedValue({
    challengeId: "challenge",
    options: { challenge: "c" },
  });
  fakes.finishWebAuthnRegistration.mockResolvedValue({ id: ID });
  fakes.beginWebAuthnAuthentication.mockResolvedValue({
    challengeId: "challenge",
    options: { challenge: "c" },
  });
  fakes.finishWebAuthnAuthentication.mockResolvedValue({
    ok: true,
    userId: ID,
    passwordHash: "digest",
    locale: "fr",
  });
  fakes.beginTotpEnrollment.mockResolvedValue({
    secretBase32: "MFRGGZDFMZTWQ2LK",
    otpauthUri: "otpauth://totp/Example:user?secret=MFRGGZDFMZTWQ2LK",
  });
  fakes.finishTotpEnrollment.mockResolvedValue({ id: ID });
  fakes.finishTotpAuthentication.mockResolvedValue({
    ok: true,
    userId: ID,
    passwordHash: "digest",
    locale: "fr",
  });
  fakes.beginWebAuthnStepUp.mockResolvedValue({
    challengeId: "challenge",
    options: { challenge: "c" },
  });
  fakes.finishWebAuthnStepUp.mockResolvedValue({ ok: true, until: new Date() });
  fakes.finishTotpStepUp.mockResolvedValue({ ok: true, until: new Date() });
  fakes.touchTrustedDeviceMfa.mockResolvedValue(undefined);
  vi.mocked(readMfaPendingToken).mockResolvedValue("mfa-pending-token");
  vi.mocked(openSession).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("the table", () => {
  it("has a row for every exported handler, and none for a handler that is gone", () => {
    expect(Object.keys(ROWS).sort()).toEqual(Object.keys(HANDLERS).sort());
  });

  it("reads every route file there is", () => {
    const folder = fileURLToPath(new URL(".", import.meta.url));
    const routes = readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith("route.ts"))
      .map((file) => file.replace(/\/?route\.ts$/, ""));
    expect(routes.sort()).toEqual(Object.keys(ROUTES).sort());
  });
});

describe.each(Object.entries(ROWS))("%s", (key, row) => {
  it.each(SESSIONS)("sent by %s", async (_, user) => {
    vi.mocked(readCurrentUser).mockResolvedValue(user);
    // Registration reads the raw session so a passkey can still be enrolled.
    vi.mocked(readSignedInSession).mockResolvedValue(user);
    const service =
      row.calls === "trackEvent" ? vi.mocked(trackEvent) : row.calls ? fakes[row.calls] : null;
    const response = await send(key, row);
    const refused = refusal(row, user);

    if (refused !== null) {
      expect(response.status).toBe(refused);
      if (refused !== 303) {
        expect(await response.json()).toMatchObject({
          messageKey: refused === 401 ? "errors.NON_AUTHENTICATED" : "errors.NOT_AUTHORISED",
        });
      }
      if (service) expect(service).not.toHaveBeenCalled();
      return;
    }

    // Reached its service: nothing refused on the way, least of all the request.
    expect(response.status).toBeLessThan(400);
    if (!service) return;
    expect(service).toHaveBeenCalledTimes(1);
    if (row.actor) {
      expect(service.mock.calls[0]).toContainEqual(
        expect.objectContaining({ id: user?.id, role: user?.role }),
      );
    }
  });
});
