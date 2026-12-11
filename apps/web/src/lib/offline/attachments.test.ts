import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueActivity } from "./delivery";
import {
  MAX_PENDING_PHOTO_BYTES,
  attach,
  flushAttachments,
  onAttachmentActivity,
  retryAttachment,
} from "./attachments";
import { database, type PendingAttachment } from "./db";
import { setQueueOwner } from "@mtm/domain/offline/owner";
import { OTHER_ACCOUNT_KEY, QUEUE_OWNER_HEADER } from "@mtm/domain/sync";
import { toBusinessDay } from "@mtm/domain";
import { deferred } from "@/test/deferred";
import { outlast, useQueueClock } from "@/test/queue-clock";
import { FOREGROUND_WAIT_MS } from "./queue";

/**
 * The photograph queue, against a real IndexedDB and a stand-in server.
 *
 * Three requests per photograph — ticket, upload, confirmation — and any of them
 * can meet a portal, a lapsed session, a dead connection or a phone put back in
 * a pocket. A drain here is what a reload does: everything it knows is read
 * from the device.
 */

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EXPENSE = "33333333-3333-4333-8333-333333333333";
const STORAGE = "https://storage.example.com/receipts/upload";
const OLD_STORAGE = "https://storage.example.com/receipts/lapsed";
const NEW_KEY = "2026-09/2026-09-12/11111111-1111-4111-8111-111111111111.jpg";
const OLD_KEY = "2026-09/2026-09-12/22222222-2222-4222-8222-222222222222.jpg";

type Reply = { status: number; body?: unknown };
type Step = "ticket" | "put" | "confirm";
/** An answer, a network failure (throw), or an answer that arrives when the test says so. */
type Answer = (request: {
  body: Record<string, unknown> | null;
  url: string;
}) => Reply | Promise<Reply>;

interface Logged {
  step: Step;
  url: string;
  headers: Headers;
  body: Record<string, unknown> | null;
}

const answers: Record<Step, Answer> = {
  ticket: () => ({ status: 200, body: { key: NEW_KEY, url: STORAGE, expiresInSeconds: 900 } }),
  put: () => ({ status: 200 }),
  confirm: () => ({ status: 200, body: { attachment: { id: "x" }, alreadyRecorded: false } }),
};

/** A stand-in for the application and the object store, and a log of what reached them. */
function network(script: Partial<Record<Step, Answer>> = {}) {
  const log: Logged[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const body =
        init.method === "PUT" ? null : (JSON.parse(init.body as string) as Record<string, unknown>);
      const step: Step = init.method === "PUT" ? "put" : (body!.intent as Step);
      log.push({ step, url, headers, body });
      const reply = await (script[step] ?? answers[step])({ body, url });
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
      });
    }),
  );
  return log;
}

const offline = () => {
  throw new TypeError("Failed to fetch");
};

/** Answers in order, then as the last one does. */
function inTurn(...replies: Answer[]): Answer {
  let turn = 0;
  return (request) => replies[Math.min(turn++, replies.length - 1)]!(request);
}

function nextActivity(): Promise<QueueActivity> {
  return new Promise((resolve) => {
    const stop = onAttachmentActivity((activity) => {
      stop();
      resolve(activity);
    });
  });
}

let sequence = 0;

async function queuedPhoto(extra: Partial<PendingAttachment> = {}): Promise<PendingAttachment> {
  sequence += 1;
  const record: PendingAttachment = {
    id: `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`,
    blob: new Blob(["jpeg"], { type: "image/jpeg" }),
    contentType: "image/jpeg",
    fileName: null,
    subject: { expenseId: EXPENSE },
    day: toBusinessDay("2026-09-12"),
    ownerId: ADA,
    queuedAt: sequence,
    attempts: 0,
    sizeBytes: 4,
    ...extra,
  };
  await database.pendingAttachments.put(record);
  return record;
}

const photo = () => ({
  blob: new Blob(["jpeg"], { type: "image/jpeg" }),
  contentType: "image/jpeg",
  fileName: "receipt.jpg",
  subject: { expenseId: EXPENSE },
  day: toBusinessDay("2026-09-12"),
});

const stored = (id: string) => database.pendingAttachments.get(id);
const steps = (log: Logged[]) => log.map((entry) => entry.step);
/** What a reload finds: the backoff it left behind has run out. */
const timePasses = (id: string) =>
  database.pendingAttachments.update(id, { nextRetryAt: undefined });

beforeEach(async () => {
  useQueueClock();
  await database.pendingAttachments.clear();
  setQueueOwner(ADA);
});

afterEach(() => {
  vi.useRealTimers();
  setQueueOwner(null);
});

describe("attach", () => {
  it("keeps the photograph on the device before anything is sent, and forgets it once named back", async () => {
    let keptWhenAsked = -1;
    const log = network({
      ticket: async () => {
        keptWhenAsked = await database.pendingAttachments.count();
        return { status: 200, body: { key: NEW_KEY, url: STORAGE, expiresInSeconds: 900 } };
      },
    });

    const outcome = await attach(photo());

    expect(outcome.status).toBe("uploaded");
    expect(keptWhenAsked).toBe(1);
    expect(steps(log)).toEqual(["ticket", "put", "confirm"]);
    // The account on each call to the application; nothing of it goes to storage.
    expect(log.map((entry) => entry.headers.get(QUEUE_OWNER_HEADER))).toEqual([ADA, null, ADA]);
    expect(log[0]?.body).toMatchObject({
      intent: "ticket",
      sizeBytes: 4,
      day: toBusinessDay("2026-09-12"),
    });
    expect(log[2]?.body).toMatchObject({ objectKey: NEW_KEY, subject: { expenseId: EXPENSE } });
    // The server keeps no file name, so none is sent.
    expect(log[2]?.body).not.toHaveProperty("fileName");
    expect(await database.pendingAttachments.count()).toBe(0);
  });

  it("answers `queued` past the wait, carries on uploading, and announces what landed", async () => {
    const upload = deferred<Reply>();
    const log = network({ put: () => upload.promise });

    const pending = attach(photo());
    await outlast(FOREGROUND_WAIT_MS);
    const outcome = await pending;
    expect(outcome).toEqual({ status: "queued", id: expect.any(String) });
    const [kept] = await database.pendingAttachments.toArray();
    expect(kept).toMatchObject({ ownerId: ADA, upload: { key: NEW_KEY, stored: false } });

    const heard = nextActivity();
    upload.resolve({ status: 200 });
    expect(await heard).toEqual({ sent: 1, reachable: true });
    expect(steps(log)).toEqual(["ticket", "put", "confirm"]);
    expect(await database.pendingAttachments.count()).toBe(0);
  });

  it("hands a refusal to the picker still waiting, and keeps nothing of it", async () => {
    network({
      ticket: () => ({
        status: 422,
        body: { code: "INVALID_INPUT", messageKey: "attachment.tooLarge", params: { limit: 15 } },
      }),
    });

    expect(await attach(photo())).toEqual({
      status: "rejected",
      messageKey: "attachment.tooLarge",
      params: { limit: 15 },
    });
    expect(await database.pendingAttachments.count()).toBe(0);
  });

  it("refuses a file the door would refuse, saying why, before anything is sent", async () => {
    const log = network();

    expect(await attach({ ...photo(), blob: new Blob(["<p>"]), contentType: "text/html" })).toEqual(
      { status: "rejected", messageKey: "attachment.unsupportedType" },
    );
    expect(log).toHaveLength(0);
    expect(await database.pendingAttachments.count()).toBe(0);
  });

  it("keeps a refusal that arrives once the picker has moved on, to be shown", async () => {
    const ticket = deferred<Reply>();
    network({ ticket: () => ticket.promise });

    const pending = attach(photo());
    await outlast(FOREGROUND_WAIT_MS);
    expect(await pending).toMatchObject({ status: "queued" });
    const heard = nextActivity();
    ticket.resolve({
      status: 422,
      body: { code: "INVALID_INPUT", messageKey: "attachment.unsupportedType" },
    });
    expect(await heard).toEqual({ sent: 0, reachable: true });
    expect(await database.pendingAttachments.toArray()).toMatchObject([
      { rejectedReasonKey: "attachment.unsupportedType" },
    ]);
  });

  it("keeps a refusal that arrives once the picker has unmounted, to be shown", async () => {
    const ticket = deferred<Reply>();
    const log = network({ ticket: () => ticket.promise });
    const leaving = new AbortController();

    const pending = attach(photo(), { signal: leaving.signal });
    // The picker goes while the ticket is being asked for.
    await vi.waitFor(() => expect(steps(log)).toEqual(["ticket"]));
    leaving.abort();
    expect(await pending).toMatchObject({ status: "queued" });
    const heard = nextActivity();
    ticket.resolve({
      status: 422,
      body: { code: "INVALID_INPUT", messageKey: "attachment.unsupportedType" },
    });
    expect(await heard).toEqual({ sent: 0, reachable: true });
    expect(await database.pendingAttachments.toArray()).toMatchObject([
      { rejectedReasonKey: "attachment.unsupportedType" },
    ]);
  });

  it("keeps nothing, and sends nothing, for a tab no account has named", async () => {
    setQueueOwner(null);
    const log = network();

    expect(await attach(photo())).toEqual({
      status: "rejected",
      messageKey: "errors.NON_AUTHENTICATED",
    });
    expect(log).toHaveLength(0);
    expect(await database.pendingAttachments.count()).toBe(0);
  });

  it("refuses a photograph past the device's allowance, whoever's photographs fill it", async () => {
    await queuedPhoto({ ownerId: GRACE, sizeBytes: MAX_PENDING_PHOTO_BYTES - 2 });
    const log = network();

    expect(await attach(photo())).toEqual({
      status: "rejected",
      messageKey: "attachment.deviceFull",
      params: { limit: 100 },
    });
    expect(log).toHaveLength(0);
    expect(await database.pendingAttachments.count()).toBe(1);
  });

  it("keeps a photograph whose confirmation came back from a portal, with its bytes marked stored", async () => {
    network({ confirm: () => ({ status: 200, body: "<html>Wi-Fi</html>" }) });

    expect(await attach(photo())).toMatchObject({ status: "queued" });
    expect(await database.pendingAttachments.toArray()).toMatchObject([
      { upload: { key: NEW_KEY, stored: true }, attempts: 1 },
    ]);
  });
});

describe("flushAttachments resumes where the last attempt stopped", () => {
  it("sends the bytes again under the same ticket when the upload was cut off", async () => {
    const item = await queuedPhoto();
    network({ put: offline });

    const summary = await flushAttachments();
    expect(summary).toMatchObject({ sent: 0, remaining: 1, reachable: false });
    expect(summary.nextAttemptAt).toBeGreaterThan(Date.now());
    expect(await stored(item.id)).toMatchObject({
      attempts: 1,
      upload: { key: NEW_KEY, url: STORAGE, stored: false },
    });

    // Still inside its backoff: left alone.
    const early = network();
    await flushAttachments();
    expect(early).toHaveLength(0);

    await timePasses(item.id);
    const log = network();
    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["put", "confirm"]);
    expect(log[1]?.body).toMatchObject({ clientMutationId: item.id, objectKey: NEW_KEY });
  });

  it("asks for another ticket rather than use one past its time", async () => {
    await queuedPhoto({
      upload: { key: OLD_KEY, url: OLD_STORAGE, expiresAt: Date.now() + 30_000, stored: false },
    });
    const log = network();

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["ticket", "put", "confirm"]);
    expect(log[1]?.url).toBe(STORAGE);
    expect(log[2]?.body).toMatchObject({ objectKey: NEW_KEY });
  });

  it("does not send bytes storage already took: the confirmation is replayed on their key", async () => {
    const item = await queuedPhoto({
      // Lapsed since: the server answers a replay whatever became of the ticket.
      upload: { key: OLD_KEY, url: OLD_STORAGE, expiresAt: Date.now() - 1, stored: true },
    });
    const log = network({
      confirm: () => ({ status: 200, body: { attachment: { id: "x" }, alreadyRecorded: true } }),
    });

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["confirm"]);
    expect(log[0]?.body).toMatchObject({ clientMutationId: item.id, objectKey: OLD_KEY });
  });

  it("starts over from a new ticket when a key can no longer be confirmed", async () => {
    const incomplete: Answer = () => ({
      status: 409,
      body: { code: "CONFLICT", messageKey: "attachment.uploadIncomplete" },
    });
    const item = await queuedPhoto({
      upload: { key: OLD_KEY, url: OLD_STORAGE, expiresAt: Date.now() - 1, stored: true },
    });
    const log = network({ confirm: inTurn(incomplete, answers.confirm) });

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["confirm", "ticket", "put", "confirm"]);
    expect(log.filter((entry) => entry.step === "confirm").map((e) => e.body?.objectKey)).toEqual([
      OLD_KEY,
      NEW_KEY,
    ]);
    expect(await stored(item.id)).toBeUndefined();
  });

  it("starts over once per drain, then waits, remembering every key it confirmed", async () => {
    const item = await queuedPhoto({
      upload: { key: OLD_KEY, url: OLD_STORAGE, expiresAt: Date.now() - 1, stored: true },
    });
    const log = network({
      confirm: () => ({
        status: 409,
        body: { code: "CONFLICT", messageKey: "attachment.uploadIncomplete" },
      }),
    });

    expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 1, reachable: true });
    expect(steps(log)).toEqual(["confirm", "ticket", "put", "confirm"]);
    const kept = await stored(item.id);
    expect(kept).toMatchObject({ attempts: 1, spentKeys: [OLD_KEY, NEW_KEY] });
    expect(kept?.upload).toBeUndefined();
    expect(kept?.rejectedReasonKey).toBeUndefined();
  });

  it("hears a confirmation recorded under an earlier key as the photograph attached", async () => {
    const item = await queuedPhoto({
      upload: { key: NEW_KEY, url: STORAGE, expiresAt: Date.now() + 600_000, stored: true },
      spentKeys: [OLD_KEY],
    });
    const log = network({
      confirm: ({ body }) =>
        body?.objectKey === OLD_KEY
          ? { status: 200, body: { attachment: { id: "x" }, alreadyRecorded: true } }
          : { status: 409, body: { code: "CONFLICT", messageKey: "sync.mutationReused" } },
    });

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(log.map((entry) => entry.body?.objectKey)).toEqual([NEW_KEY, OLD_KEY]);
    expect(await stored(item.id)).toBeUndefined();
  });

  it("shows a reused mutation id no earlier key accounts for as refused", async () => {
    const item = await queuedPhoto({
      upload: { key: NEW_KEY, url: STORAGE, expiresAt: Date.now() + 600_000, stored: true },
    });
    network({
      confirm: () => ({
        status: 409,
        body: { code: "CONFLICT", messageKey: "sync.mutationReused" },
      }),
    });

    await flushAttachments();
    expect(await stored(item.id)).toMatchObject({ rejectedReasonKey: "sync.mutationReused" });
  });

  it("asks for another ticket when storage refuses the signed URL", async () => {
    await queuedPhoto({
      upload: { key: OLD_KEY, url: OLD_STORAGE, expiresAt: Date.now() + 600_000, stored: false },
    });
    const log = network({
      put: ({ url }) => (url === OLD_STORAGE ? { status: 403 } : { status: 200 }),
    });

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["put", "ticket", "put", "confirm"]);
    expect(log[3]?.body).toMatchObject({ objectKey: NEW_KEY });
  });

  it("waits, with its progress, on a cap, a server error or a store that did not answer", async () => {
    const cases: { script: Partial<Record<Step, Answer>>; progress: unknown }[] = [
      {
        script: {
          ticket: () => ({
            status: 429,
            body: { code: "CONFLICT", messageKey: "attachment.tooManyUploads" },
          }),
        },
        progress: undefined,
      },
      { script: { put: () => ({ status: 503 }) }, progress: { key: NEW_KEY, stored: false } },
      {
        script: { confirm: () => ({ status: 500, body: { code: "INTERNAL" } }) },
        progress: { key: NEW_KEY, stored: true },
      },
      {
        script: {
          confirm: () => ({
            status: 409,
            body: { code: "CONFLICT", messageKey: "attachment.storageUnreachable" },
          }),
        },
        progress: { key: NEW_KEY, stored: true },
      },
    ];

    for (const { script, progress } of cases) {
      await database.pendingAttachments.clear();
      const item = await queuedPhoto();
      await queuedPhoto();
      const log = network(script);

      expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 2, reachable: true });
      const kept = await stored(item.id);
      expect(kept?.rejectedReasonKey).toBeUndefined();
      expect(kept?.attempts).toBe(1);
      if (progress === undefined) expect(kept?.upload).toBeUndefined();
      else expect(kept?.upload).toMatchObject(progress as object);
      // It stops there rather than hammer the next one.
      expect(log.filter((entry) => entry.step === "ticket")).toHaveLength(1);
    }
  });

  it.each([
    ["no lifetime at all", { key: NEW_KEY, url: STORAGE }],
    ["a lifetime of zero", { key: NEW_KEY, url: STORAGE, expiresInSeconds: 0 }],
    [
      "a lifetime too short to reach storage in",
      { key: NEW_KEY, url: STORAGE, expiresInSeconds: 30 },
    ],
  ])(
    "waits out a backoff on a ticket with %s, rather than asking again at once",
    async (_label, ticket) => {
      // Asked for again straight away, the same ticket comes back, and the drain
      // loops on one request after another until the tab dies.
      const item = await queuedPhoto();
      const log = network({ ticket: () => ({ status: 200, body: ticket }) });

      expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 1, reachable: true });
      expect(steps(log)).toEqual(["ticket"]);
      const kept = await stored(item.id);
      expect(kept?.upload).toBeUndefined();
      expect(kept?.attempts).toBe(1);
      expect(kept?.nextRetryAt).toBeGreaterThan(Date.now());
    },
  );

  it("asks for at most two tickets in one attempt, however storage answers", async () => {
    // Storage refuses every signed URL: the first ticket, and the one asked for
    // after the restart, and then the photograph waits.
    const item = await queuedPhoto();
    const log = network({ put: () => ({ status: 403 }) });

    expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 1 });
    expect(steps(log)).toEqual(["ticket", "put", "ticket", "put"]);
    expect((await stored(item.id))?.attempts).toBe(1);
  });

  it("keeps a refusal and its reason, and does not upload it again until asked", async () => {
    const item = await queuedPhoto();
    network({
      confirm: () => ({
        status: 422,
        body: { code: "INVALID_INPUT", messageKey: "attachment.contentMismatch" },
      }),
    });

    expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 1 });
    expect(await stored(item.id)).toMatchObject({
      rejectedReasonKey: "attachment.contentMismatch",
    });

    const idle = network();
    await flushAttachments();
    expect(idle).toHaveLength(0);

    await retryAttachment(item.id);
    // The server threw that upload away with its refusal: a fresh one goes up.
    const log = network({
      confirm: inTurn(
        () => ({
          status: 409,
          body: { code: "CONFLICT", messageKey: "attachment.uploadIncomplete" },
        }),
        answers.confirm,
      ),
    });
    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["confirm", "ticket", "put", "confirm"]);
  });

  it("waits without a backoff on a lapsed session or another account's, and says why", async () => {
    for (const [reply, blocked] of [
      [{ status: 401, body: { code: "NON_AUTHENTICATED" } }, "NON_AUTHENTICATED"],
      [{ status: 409, body: { code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY } }, "OTHER_ACCOUNT"],
    ] as const) {
      await database.pendingAttachments.clear();
      const first = await queuedPhoto();
      await queuedPhoto();
      const log = network({ ticket: () => reply });

      expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 2, blocked });
      expect(log).toHaveLength(1);
      expect(await stored(first.id)).toMatchObject({ attempts: 0 });
    }
  });

  it("slows down on a proxy's refusal, which says nothing about the session", async () => {
    const item = await queuedPhoto();
    network({ ticket: () => ({ status: 403, body: "Forbidden by proxy" }) });

    const summary = await flushAttachments();
    expect(summary).toMatchObject({ sent: 0, remaining: 1, reachable: true });
    expect(summary.blocked).toBeUndefined();
    expect(await stored(item.id)).toMatchObject({ attempts: 1 });
  });

  it("stops at the first photograph the network cannot carry", async () => {
    await queuedPhoto();
    await queuedPhoto();
    vi.stubGlobal("fetch", vi.fn(offline));

    expect(await flushAttachments()).toMatchObject({ sent: 0, remaining: 2, reachable: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("flushAttachments sends a photograph only as the account that took it", () => {
  it("uploads this account's photographs and leaves another's, and an ownerless one, alone", async () => {
    const mine = await queuedPhoto();
    const theirs = await queuedPhoto({ ownerId: GRACE });
    const nobodys = await queuedPhoto({ ownerId: undefined });
    const log = network();

    expect(await flushAttachments()).toMatchObject({ sent: 1, remaining: 0 });
    expect(steps(log)).toEqual(["ticket", "put", "confirm"]);
    expect(log[2]?.body).toMatchObject({ clientMutationId: mine.id });
    expect(await stored(theirs.id)).toBeDefined();
    expect(await stored(nobodys.id)).toBeDefined();
  });

  it("stops before the bytes when the tab's account changes mid-drain", async () => {
    const item = await queuedPhoto();
    const log = network({
      ticket: () => {
        setQueueOwner(GRACE);
        return { status: 200, body: { key: NEW_KEY, url: STORAGE, expiresInSeconds: 900 } };
      },
    });

    await flushAttachments();
    expect(steps(log)).toEqual(["ticket"]);
    // Kept for its owner, with the ticket it was issued.
    expect(await stored(item.id)).toMatchObject({
      ownerId: ADA,
      attempts: 0,
      upload: { key: NEW_KEY, stored: false },
    });
  });
});
