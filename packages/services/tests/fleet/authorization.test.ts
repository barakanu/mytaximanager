import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { endAssignment, replaceDriver } from "../../src/fleet/assignments";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { upsertDriver } from "../../src/fleet/drivers";
import { createLogEntry, updateLogEntry } from "../../src/fleet/logbook";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { savePaper } from "../../src/fleet/papers";
import { completeTask, createTask, reopenTask, updateTask } from "../../src/fleet/tasks";
import type { Actor } from "../../src/shared/actor";
import { createManagingPartner, createPartner, db, resetDatabase } from "../support/helpers";

/**
 * Who may keep the fleet's records, asked by the services themselves.
 *
 * The motorcycles, the riders, their rides, the papers, the to-do list and the
 * logbook are the manager's to write, and a managing partner's. A partner
 * reads them. Every writer below refuses a partner before it reads its input:
 * the input handed in is empty on purpose, so a writer that validated or
 * queried first would fail here with another error than NOT_AUTHORISED.
 */

const TODAY = toBusinessDay("2026-09-07");
const SOME_ID = "00000000-0000-7000-8000-000000000001";
const NOTHING = {} as never;

let partner: Actor;

beforeEach(async () => {
  await resetDatabase();
  partner = await createPartner();
});

describe("a partner is refused every write to the fleet's records", () => {
  const writes: readonly (readonly [string, (actor: Actor) => Promise<unknown>])[] = [
    ["upsertMotorcycle", (actor) => upsertMotorcycle(NOTHING, actor, TODAY)],
    ["savePaper", (actor) => savePaper(NOTHING, actor, TODAY)],
    ["upsertDriver", (actor) => upsertDriver(NOTHING, actor, TODAY)],
    ["anonymizeDriver", (actor) => anonymizeDriver(SOME_ID, actor, new Date())],
    ["endAssignment", (actor) => endAssignment(NOTHING, actor, TODAY)],
    ["replaceDriver", (actor) => replaceDriver(NOTHING, actor, TODAY)],
    ["createTask", (actor) => createTask(NOTHING, actor)],
    ["updateTask", (actor) => updateTask(NOTHING, actor)],
    ["completeTask", (actor) => completeTask(SOME_ID, actor, new Date())],
    ["reopenTask", (actor) => reopenTask(SOME_ID, actor)],
    ["createLogEntry", (actor) => createLogEntry(NOTHING, actor, TODAY)],
    ["updateLogEntry", (actor) => updateLogEntry(NOTHING, actor, TODAY)],
  ];

  it.each(writes)("%s", async (_name, write) => {
    await expect(write(partner)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    // The role gate writes AUTHORIZATION_DENIED; nothing else lands.
    expect(await db.auditEvent.count({ where: { action: { not: "AUTHORIZATION_DENIED" } } })).toBe(
      0,
    );
    expect(
      await db.auditEvent.count({
        where: { action: "AUTHORIZATION_DENIED", actorId: partner.id },
      }),
    ).toBe(1);
  });

  it.each(writes)(
    "%s is not refused to a managing partner for their role",
    async (_name, write) => {
      const managingPartner = await createManagingPartner();
      // Past the role check, the empty input fails on something else: any
      // refusal but NOT_AUTHORISED says the role was accepted.
      await expect(write(managingPartner)).rejects.not.toMatchObject({ code: "NOT_AUTHORISED" });
    },
  );
});
