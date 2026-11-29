import { describe, expect, it } from "vitest";
import {
  blockedBy,
  interpretAttachmentFailure,
  interpretSubmitResponse,
  isApplicationError,
  planFlush,
  readBody,
} from "./outcome";
import { OTHER_ACCOUNT_KEY, type SyncOperationStatus } from "@mtm/domain/sync";

/**
 * What the server's answer means for an entry sitting on a phone.
 *
 * The decision is: keep it and try again, or stop sending it because it will
 * not be accepted as it stands. Wrong in the safe direction costs a retry. Wrong in the other, a
 * day's takings the manager believes he recorded and nobody has.
 */

const ID = "11111111-1111-4111-8111-111111111111";

describe("interpretSubmitResponse", () => {
  it("accepts a success that names the entry", () => {
    expect(
      interpretSubmitResponse(200, { results: [{ clientMutationId: ID, status: "applied" }] }, ID),
    ).toEqual({ status: "accepted" });
  });

  it("accepts a replay the server had already seen", () => {
    expect(
      interpretSubmitResponse(
        200,
        { results: [{ clientMutationId: ID, status: "duplicate" }] },
        ID,
      ),
    ).toEqual({ status: "accepted" });
  });

  it("keeps an entry when a 200 does not name it", () => {
    // A captive portal or a login page answers 200 too. Taking that as accepted
    // would drop takings nobody received.
    expect(interpretSubmitResponse(200, {}, ID)).toEqual({ status: "queued" });
    expect(
      interpretSubmitResponse(
        200,
        { results: [{ clientMutationId: "someone-else", status: "applied" }] },
        ID,
      ),
    ).toEqual({ status: "queued" });
  });

  it("reads a refusal hidden inside a 200, with the parameters its message needs", () => {
    expect(
      interpretSubmitResponse(
        200,
        {
          results: [
            {
              clientMutationId: ID,
              status: "rejected",
              messageKey: "validation.revenueAlreadyRecorded",
              params: { number: 3 },
            },
          ],
        },
        ID,
      ),
    ).toEqual({
      status: "rejected",
      messageKey: "validation.revenueAlreadyRecorded",
      params: { number: 3 },
    });
  });

  it("keeps an entry when the server is having a bad moment", () => {
    for (const status of [500, 502, 503, 504]) {
      expect(interpretSubmitResponse(status, {}, ID).status).toBe("queued");
    }
  });

  it("keeps an entry when the session lapsed while the device was away", () => {
    // A 401 is not a judgement on the data. Dropping it would lose a day's
    // takings to nothing worse than a signed-out phone.
    expect(interpretSubmitResponse(401, { code: "NON_AUTHENTICATED" }, ID).status).toBe("queued");
  });

  it("keeps an entry the server asked to slow down about", () => {
    expect(interpretSubmitResponse(429, {}, ID).status).toBe("queued");
  });

  it("keeps an entry the server could not get to", () => {
    // `failed` is the server's own trouble, `skipped` was never tried, and a
    // status this release has never heard of is not a verdict either.
    const fromALaterRelease = "deferred" as unknown as SyncOperationStatus;
    for (const status of ["failed", "skipped", fromALaterRelease, undefined] as const) {
      expect(
        interpretSubmitResponse(
          200,
          { results: [{ clientMutationId: ID, ...(status ? { status } : {}) }] },
          ID,
        ),
      ).toEqual({ status: "queued" });
    }
  });

  it("keeps an entry when the session cannot take it", () => {
    expect(
      interpretSubmitResponse(409, { code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY }, ID),
    ).toEqual({ status: "queued" });
    expect(interpretSubmitResponse(403, { code: "NOT_AUTHORISED" }, ID)).toEqual({
      status: "queued",
    });
  });

  it("keeps an entry a proxy or a portal refused", () => {
    // Not this application's body, so not this application's judgement.
    for (const status of [400, 403, 404, 407, 413]) {
      expect(interpretSubmitResponse(status, {}, ID)).toEqual({ status: "queued" });
    }
  });

  it("refuses an entry the application will not take, and still says something", () => {
    expect(interpretSubmitResponse(422, { messageKey: "errors.INVALID_INPUT" }, ID)).toEqual({
      status: "rejected",
      messageKey: "errors.INVALID_INPUT",
    });
    expect(
      interpretSubmitResponse(409, { code: "CONFLICT", messageKey: "sync.mutationReused" }, ID),
    ).toEqual({ status: "rejected", messageKey: "sync.mutationReused" });
  });
});

describe("isApplicationError", () => {
  it("recognises this application's error body and nothing else", () => {
    expect(isApplicationError({ code: "CONFLICT" })).toBe(true);
    expect(isApplicationError({ messageKey: "errors.INTERNAL" })).toBe(true);
    expect(isApplicationError({})).toBe(false);
    expect(isApplicationError({ code: 404 })).toBe(false);
  });
});

describe("planFlush", () => {
  it("forgets what landed and keeps what was refused", () => {
    const plan = planFlush(
      ["a", "b", "c"],
      [
        { clientMutationId: "a", status: "applied" },
        { clientMutationId: "b", status: "duplicate" },
        {
          clientMutationId: "c",
          status: "rejected",
          messageKey: "validation.notInService",
          params: { number: 2 },
        },
      ],
    );

    expect(plan.settled).toEqual(["a", "b"]);
    expect(plan.rejected).toEqual([
      { id: "c", messageKey: "validation.notInService", params: { number: 2 } },
    ]);
    expect(plan.retryLater).toEqual([]);
    expect(plan.unanswered).toEqual([]);
    expect(plan.untried).toEqual([]);
  });

  it("gives a refusal with no message something to show", () => {
    expect(planFlush(["a"], [{ clientMutationId: "a", status: "rejected" }]).rejected).toEqual([
      { id: "a", messageKey: "errors.INVALID_INPUT" },
    ]);
  });

  it("acts only on what was sent, and counts apart what went unnamed", () => {
    const plan = planFlush(
      ["a", "b"],
      [
        { clientMutationId: "a", status: "applied" },
        { clientMutationId: "stranger", status: "applied" },
        { status: "applied" },
      ],
    );
    // Not a failure the server reported: it never named `b` at all, which is
    // what the device counts towards giving up on it.
    expect(plan).toEqual({
      settled: ["a"],
      rejected: [],
      retryLater: [],
      unanswered: ["b"],
      untried: [],
    });
  });

  it("tries again later what the server failed on, or answered in a way it does not know", () => {
    // A status a later release of the server may send; the type does not know
    // it, and neither does this device.
    const fromALaterRelease = "postponed" as unknown as SyncOperationStatus;
    const plan = planFlush(
      ["a", "b", "c"],
      [
        { clientMutationId: "a", status: "failed" },
        { clientMutationId: "b", status: fromALaterRelease },
        { clientMutationId: "c", status: "applied" },
      ],
    );
    expect(plan).toEqual({
      settled: ["c"],
      rejected: [],
      retryLater: ["a", "b"],
      unanswered: [],
      untried: [],
    });
  });

  it("puts every id sent in exactly one list, whatever comes back", () => {
    const plan = planFlush(
      ["a", "b"],
      [
        { clientMutationId: "a", status: "rejected", messageKey: "validation.notInService" },
        { clientMutationId: "a", status: "applied" },
        { clientMutationId: "b", status: "duplicate" },
        { clientMutationId: "b", status: "duplicate" },
      ],
    );
    expect(plan).toEqual({
      settled: ["b"],
      rejected: [{ id: "a", messageKey: "validation.notInService" }],
      retryLater: [],
      unanswered: [],
      untried: [],
    });
  });

  it("leaves what the server did not get to exactly as it was", () => {
    const plan = planFlush(
      ["a", "b", "c"],
      [
        { clientMutationId: "a", status: "failed" },
        { clientMutationId: "b", status: "skipped" },
        { clientMutationId: "c", status: "skipped" },
      ],
    );
    expect(plan).toEqual({
      settled: [],
      rejected: [],
      retryLater: ["a"],
      unanswered: [],
      untried: ["b", "c"],
    });
  });

  it("plans nothing from nothing", () => {
    expect(planFlush([], [])).toEqual({
      settled: [],
      rejected: [],
      retryLater: [],
      unanswered: [],
      untried: [],
    });
  });
});

describe("blockedBy", () => {
  it("tells a session problem apart from a network fault or a refused entry", () => {
    expect(blockedBy(401, { code: "NON_AUTHENTICATED" })).toBe("NON_AUTHENTICATED");
    expect(blockedBy(403, { code: "NOT_AUTHORISED" })).toBe("NOT_AUTHORISED");
    expect(blockedBy(409, { messageKey: OTHER_ACCOUNT_KEY })).toBe("OTHER_ACCOUNT");
    expect(blockedBy(409, { messageKey: "sync.mutationReused" })).toBeNull();
    expect(blockedBy(500, {})).toBeNull();
    expect(blockedBy(200, {})).toBeNull();
  });

  it("does not take a proxy's refusal for the application's", () => {
    expect(blockedBy(401, {})).toBeNull();
    expect(blockedBy(403, {})).toBeNull();
  });
});

describe("interpretAttachmentFailure", () => {
  it("keeps a photograph through a failure that says nothing about it", () => {
    for (const [status, body] of [
      [500, { code: "INTERNAL", messageKey: "errors.INTERNAL" }],
      [502, {}],
      [503, { code: "CONFLICT", messageKey: "attachment.storageUnavailable" }],
      [408, {}],
      [429, { code: "CONFLICT", messageKey: "attachment.tooManyUploads" }],
      [409, { code: "CONFLICT", messageKey: "attachment.storageUnreachable" }],
      // A proxy's refusals: `readBody` has turned their pages into `{}`.
      [403, {}],
      [404, {}],
    ] as const) {
      expect(interpretAttachmentFailure(status, body)).toEqual({ kind: "retry" });
    }
  });

  it("waits for its owner on a lapsed session or another account's", () => {
    expect(interpretAttachmentFailure(401, { code: "NON_AUTHENTICATED" })).toEqual({
      kind: "blocked",
      blocked: "NON_AUTHENTICATED",
    });
    expect(
      interpretAttachmentFailure(409, { code: "CONFLICT", messageKey: OTHER_ACCOUNT_KEY }),
    ).toEqual({ kind: "blocked", blocked: "OTHER_ACCOUNT" });
  });

  it("starts the upload again when its key can no longer be confirmed", () => {
    for (const messageKey of ["attachment.uploadIncomplete", "attachment.unrecognisedKey"]) {
      expect(
        interpretAttachmentFailure(messageKey.endsWith("Key") ? 422 : 409, {
          code: "CONFLICT",
          messageKey,
        }),
      ).toEqual({ kind: "restart" });
    }
  });

  it("recognises a mutation id already recorded with another key", () => {
    expect(
      interpretAttachmentFailure(409, { code: "CONFLICT", messageKey: "sync.mutationReused" }),
    ).toEqual({ kind: "reused" });
  });

  it("stops on the application's verdict about the photograph or its record", () => {
    expect(
      interpretAttachmentFailure(422, {
        code: "INVALID_INPUT",
        messageKey: "attachment.tooLarge",
        params: { limit: 15 },
      }),
    ).toEqual({ kind: "refused", messageKey: "attachment.tooLarge", params: { limit: 15 } });
    expect(
      interpretAttachmentFailure(403, {
        code: "NOT_AUTHORISED",
        messageKey: "errors.NOT_AUTHORISED",
      }),
    ).toEqual({ kind: "refused", messageKey: "errors.NOT_AUTHORISED" });
    expect(interpretAttachmentFailure(422, { code: "INVALID_INPUT" })).toEqual({
      kind: "refused",
      messageKey: "errors.INTERNAL",
    });
  });
});

describe("readBody", () => {
  it("reads an object, and turns anything else into an empty one", async () => {
    const json = (text: string) => ({
      json: () => {
        try {
          return Promise.resolve(JSON.parse(text === "" ? "null" : text) as unknown);
        } catch {
          return Promise.reject(new Error("not json"));
        }
      },
    });
    expect(await readBody(json('{"results":[]}'))).toEqual({ results: [] });
    for (const text of ["null", "[1,2]", '"welcome"', "<html>Wi-Fi</html>", ""]) {
      expect(await readBody(json(text))).toEqual({});
    }
  });
});
