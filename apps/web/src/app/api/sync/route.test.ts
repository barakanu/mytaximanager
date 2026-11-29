import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OTHER_ACCOUNT_KEY,
  QUEUE_OWNER_HEADER,
  SYNC_BATCH_LIMIT,
  type SyncResult,
} from "@mtm/domain/sync";
import { blockedBy, interpretSubmitResponse, planFlush } from "@mtm/domain/offline/outcome";
import { applySyncBatch } from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { POST } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/sync`, the one door everything recorded in the field comes through.
 *
 * The services and the session are replaced at their boundary: what is under
 * test is the handler's own decisions — who may send, and what a batch must
 * look like before anything is recorded. What each operation comes to is the
 * services' (`packages/services/tests/sync/`, against a real database); here
 * their answers are only passed on, and read back through the device's own
 * interpretation (`@mtm/domain/offline/outcome`): a status the server sends and the
 * device reads differently is the bug these tests exist for.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));

vi.mock("@mtm/services", () => ({ applySyncBatch: vi.fn() }));

const MANAGER_ID = signedIn("MANAGER").id;

let sequence = 0;
function nextId(): string {
  sequence += 1;
  return `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`;
}

const MOTORCYCLE_ID = "33333333-3333-4333-8333-333333333333";
const DEBT_ID = "44444444-4444-4444-8444-444444444444";

const operations = {
  revenue: () => ({
    kind: "revenue",
    payload: {
      clientMutationId: nextId(),
      motorcycleId: MOTORCYCLE_ID,
      date: "2026-09-07",
      amount: 6000,
      type: "FULL_DAY",
      reason: null,
      note: null,
    },
  }),
  expense: (amount = 2500) => ({
    kind: "expense",
    payload: {
      clientMutationId: nextId(),
      date: "2026-09-07",
      category: "FUEL",
      amount,
      account: "CASH",
      description: "Fuel",
    },
  }),
  transfer: () => ({
    kind: "transfer",
    payload: {
      clientMutationId: nextId(),
      date: "2026-09-07",
      amount: 10_000,
      from: "CASH",
      to: "MAINTENANCE_FUND",
      label: "Top-up",
    },
  }),
  debt: () => ({
    kind: "debt",
    payload: {
      clientMutationId: nextId(),
      type: "SUPPLIER",
      counterparty: "Pièces Torricelli",
      initialAmount: 40_000,
      contractedOn: "2026-09-01",
    },
  }),
  repayment: () => ({
    kind: "repayment",
    payload: {
      clientMutationId: nextId(),
      debtId: DEBT_ID,
      date: "2026-09-07",
      amount: 5_000,
      account: "CASH",
      note: null,
    },
  }),
};

type AnyOperation = ReturnType<(typeof operations)[keyof typeof operations]>;
const idOf = (operation: AnyOperation) => operation.payload.clientMutationId;

function syncRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function send(body: unknown, headers?: Record<string, string>) {
  const response = await POST(syncRequest(body, headers));
  return { status: response.status, body: await response.json() };
}

/** The services recording every operation they are handed. */
function recordEverything() {
  vi.mocked(applySyncBatch).mockImplementation(async (operations) =>
    (operations as AnyOperation[]).map((operation): SyncResult => ({
      clientMutationId: idOf(operation),
      status: "applied",
    })),
  );
}

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));
  recordEverything();
});

afterEach(() => {
  vi.resetAllMocks();
});

/** How many batches reached the services: none, for a request turned away. */
function batchesRecorded(): number {
  return vi.mocked(applySyncBatch).mock.calls.length;
}

describe("who may send", () => {
  it("answers a request with no session 401, and the device keeps its entries", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const expense = operations.expense();

    const { status, body } = await send({ operations: [expense] });

    expect(status).toBe(401);
    expect(body).toEqual({ code: "NON_AUTHENTICATED", messageKey: "errors.NON_AUTHENTICATED" });
    expect(batchesRecorded()).toBe(0);
    // A lapsed session is not a verdict on the data.
    expect(blockedBy(status, body)).toBe("NON_AUTHENTICATED");
    expect(interpretSubmitResponse(status, body, idOf(expense))).toEqual({ status: "queued" });
  });

  it("refuses a partner's session 403 without recording anything", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));

    const { status, body } = await send({ operations: [operations.expense()] });

    expect(status).toBe(403);
    expect(body).toEqual({ code: "NOT_AUTHORISED", messageKey: "errors.NOT_AUTHORISED" });
    expect(batchesRecorded()).toBe(0);
    expect(blockedBy(status, body)).toBe("NOT_AUTHORISED");
  });

  it("refuses a queue sent for another account with the other-account answer", async () => {
    const expense = operations.expense();

    const { status, body } = await send(
      { operations: [expense] },
      { [QUEUE_OWNER_HEADER]: "somebody-who-signed-out" },
    );

    expect(status).toBe(409);
    expect(body).toEqual({ code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY });
    expect(batchesRecorded()).toBe(0);
    // Not a refusal of the entry: it waits for its own account's session.
    expect(blockedBy(status, body)).toBe("OTHER_ACCOUNT");
    expect(interpretSubmitResponse(status, body, idOf(expense))).toEqual({ status: "queued" });
  });

  it("tells a partner's session holding someone else's queue that it is someone else's", async () => {
    // Checked before the role: the tab is sending for an account that signed
    // out, and "you may not record" would be an answer about the wrong person.
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));

    const { status, body } = await send(
      { operations: [operations.expense()] },
      { [QUEUE_OWNER_HEADER]: MANAGER_ID },
    );

    expect(status).toBe(409);
    expect(blockedBy(status, body)).toBe("OTHER_ACCOUNT");
  });

  it("lets through a queue that names the signed-in account, or names no one", async () => {
    const named = await send(
      { operations: [operations.expense()] },
      { [QUEUE_OWNER_HEADER]: MANAGER_ID },
    );
    const unnamed = await send({ operations: [operations.expense()] });

    expect(named.status).toBe(200);
    expect(unnamed.status).toBe(200);
    expect(batchesRecorded()).toBe(2);
  });

  it("records under the session's account, never one the payload could name", async () => {
    const expense = operations.expense();
    await send({ operations: [expense] });

    expect(vi.mocked(applySyncBatch)).toHaveBeenCalledWith(
      [expense],
      expect.objectContaining({ id: MANAGER_ID }),
    );
  });
});

describe("the batch envelope", () => {
  it.each([
    ["a body that is not JSON", "{not json"],
    ["no operations field", { entries: [] }],
    ["an empty batch", { operations: [] }],
    ["operations that are not a list", { operations: { kind: "expense" } }],
    [
      "more operations than one batch may carry",
      { operations: Array.from({ length: SYNC_BATCH_LIMIT + 1 }, () => operations.expense()) },
    ],
  ])("refuses %s as invalid input, and records nothing", async (_label, payload) => {
    const { status, body } = await send(payload);

    expect(status).toBe(422);
    expect(body).toEqual({ code: "INVALID_INPUT", messageKey: "errors.INVALID_INPUT" });
    expect(batchesRecorded()).toBe(0);
  });

  it("accepts a batch of exactly the limit", async () => {
    const batch = Array.from({ length: SYNC_BATCH_LIMIT }, () => operations.expense());

    const { status, body } = await send({ operations: batch });

    expect(status).toBe(200);
    expect(body.results).toHaveLength(SYNC_BATCH_LIMIT);
  });

  it.each([
    ["text/plain", "text/plain;charset=UTF-8"],
    ["a form encoding", "application/x-www-form-urlencoded"],
    ["no content type at all", ""],
  ])("refuses a well-formed batch sent as %s, and records nothing", async (_label, type) => {
    // `text/plain` is what a page on another site may post without asking the
    // browser first; the body parsing as JSON must not be enough.
    const { status, body } = await send(
      { operations: [operations.expense()] },
      { "content-type": type },
    );

    expect(status).toBe(415);
    expect(body).toEqual({ code: "INVALID_INPUT", messageKey: "errors.INVALID_INPUT" });
    expect(batchesRecorded()).toBe(0);
  });

  it("accepts JSON with a charset parameter", async () => {
    const { status } = await send(
      { operations: [operations.expense()] },
      { "content-type": "application/json; charset=utf-8" },
    );
    expect(status).toBe(200);
  });
});

describe("each operation's answer", () => {
  it("passes on what the services answered, in order, which the device reads as meant", async () => {
    const applied = operations.revenue();
    const duplicate = operations.transfer();
    const refused = operations.repayment();
    const failed = operations.debt();
    const skipped = operations.expense();
    vi.mocked(applySyncBatch).mockResolvedValue([
      { clientMutationId: idOf(applied), status: "applied" },
      { clientMutationId: idOf(duplicate), status: "duplicate" },
      {
        clientMutationId: idOf(refused),
        status: "rejected",
        messageKey: "debt.exceedsOutstanding",
        params: { outstanding: 3000 },
      },
      { clientMutationId: idOf(failed), status: "failed" },
      { clientMutationId: idOf(skipped), status: "skipped" },
    ]);
    const batch = [applied, duplicate, refused, failed, skipped];

    const { status, body } = await send({ operations: batch });

    expect(status).toBe(200);
    expect(planFlush(batch.map(idOf), body.results)).toEqual({
      settled: [idOf(applied), idOf(duplicate)],
      rejected: [
        { id: idOf(refused), messageKey: "debt.exceedsOutstanding", params: { outstanding: 3000 } },
      ],
      retryLater: [idOf(failed)],
      unanswered: [],
      untried: [idOf(skipped)],
    });
    // One operation sent on its own, as a form's submit sends it.
    expect(interpretSubmitResponse(status, body, idOf(applied))).toEqual({ status: "accepted" });
    expect(interpretSubmitResponse(status, body, idOf(refused))).toEqual({
      status: "rejected",
      messageKey: "debt.exceedsOutstanding",
      params: { outstanding: 3000 },
    });
    expect(interpretSubmitResponse(status, body, idOf(failed))).toEqual({ status: "queued" });
  });
});
