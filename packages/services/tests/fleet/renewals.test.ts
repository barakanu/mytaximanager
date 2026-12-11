import { beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { toBusinessDay as day } from "@mtm/domain";
import { systemReasonOf } from "../../src/audit/events";
import { saveDriverPaper } from "../../src/fleet/driver-papers";
import { savePaper } from "../../src/fleet/papers";
import { openRenewalTasks } from "../../src/fleet/renewals";
import { getTask, listTasks } from "../../src/fleet/tasks";
import { resetFleetSettingsCache } from "../../src/shared/fleet-settings";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  resetDatabase,
  trailOf,
} from "../support/helpers";

/**
 * The follow-up time brings to a paper: an
 * insurance inside its warning window gets a renewal task, opened by the
 * worker and saying so, once per paper; recording the renewal closes it.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

function insurance(motorcycleId: string, expiresOn: string, issuedOn: string | null = null) {
  return savePaper(
    {
      motorcycleId,
      kind: "INSURANCE",
      issuedOn: issuedOn ? day(issuedOn) : null,
      expiresOn: day(expiresOn),
    },
    manager,
    TODAY,
  );
}

describe("the renewal task of an insurance", () => {
  it("is opened once per paper inside its window or past it, due the day it runs out", async () => {
    const expiring = await createMotorcycle({ number: 1 });
    const expired = await createMotorcycle({ number: 2 });
    const covered = await createMotorcycle({ number: 3 });
    const soon = await insurance(expiring.id, "2026-10-10");
    const lapsed = await insurance(expired.id, "2026-09-01");
    await insurance(covered.id, "2026-12-31");

    expect(await openRenewalTasks(TODAY)).toBe(2);
    expect(await openRenewalTasks(TODAY)).toBe(0);

    const tasks = await listTasks({ status: "OPEN", limit: 10 });
    expect(tasks).toHaveLength(2);
    const byPaper = new Map(tasks.map((one) => [one.paperId, one]));
    expect(byPaper.get(soon.id)).toMatchObject({
      title: "Renouveler l’assurance — moto 1",
      motorcycle: { id: expiring.id, number: 1 },
      dueOn: "2026-10-10",
      automatic: true,
      createdBy: null,
      recurrence: "NONE",
    });
    expect(byPaper.get(lapsed.id)?.dueOn).toBe("2026-09-01");

    // Its creation on the trail names no actor: the application opened it.
    const [created] = await trailOf("Task", byPaper.get(soon.id)!.id);
    expect(created).toMatchObject({ action: "CREATE", actor: null });
  });

  it("is not opened for a motorcycle off the road, nor for a paper with no term", async () => {
    const gone = await createMotorcycle({ number: 1 });
    await insurance(gone.id, "2026-10-10");
    await db.motorcycle.update({
      where: { id: gone.id },
      data: { leftServiceOn: new Date("2026-09-20T00:00:00.000Z") },
    });
    const undated = await createMotorcycle({ number: 2 });
    await savePaper({ motorcycleId: undated.id, kind: "INSURANCE" }, manager, TODAY);

    expect(await openRenewalTasks(TODAY)).toBe(0);
  });

  it("follows the warning window a manager set, the one the papers alert reads", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    // Thirteen days left: inside the thirty a new database starts with.
    await insurance(motorcycle.id, "2026-10-10");
    const windowOf = async (paperWarningDays: number) => {
      await db.fleetSettings.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { paperWarningDays },
      });
      resetFleetSettingsCache();
    };

    await windowOf(10);
    expect(await openRenewalTasks(TODAY)).toBe(0);
    await windowOf(13);
    expect(await openRenewalTasks(TODAY)).toBe(1);
  });

  it("is opened once however many runs race for it", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await insurance(motorcycle.id, "2026-10-10");

    const opened = await Promise.all([openRenewalTasks(TODAY), openRenewalTasks(TODAY)]);

    expect(opened.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await db.task.count()).toBe(1);
  });

  it("is closed by the renewal, and left open by an older paper typed in for the record", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await insurance(motorcycle.id, "2026-10-10");
    await openRenewalTasks(TODAY);
    const [renewal] = await listTasks({ status: "OPEN", limit: 10 });

    await insurance(motorcycle.id, "2025-10-10", "2024-10-10");
    expect((await getTask(renewal!.id)).status).toBe("OPEN");

    await insurance(motorcycle.id, "2027-10-10", "2026-09-27");
    expect(await getTask(renewal!.id)).toMatchObject({
      status: "DONE",
      completedBy: { id: manager.id },
    });
    const closing = (await trailOf("Task", renewal!.id)).find((event) => event.action === "UPDATE");
    expect(systemReasonOf(closing?.reason ?? null)).toBe("paperRenewed");
  });
});

describe("the renewal task of a licence", () => {
  it("is opened once per licence inside its window, and closed by a later one", async () => {
    const driver = await createDriver("Ada");
    const { id } = await saveDriverPaper(
      { driverId: driver.id, kind: "LICENCE", expiresOn: day("2026-10-10") },
      manager,
      TODAY,
    );

    expect(await openRenewalTasks(TODAY)).toBe(1);
    expect(await openRenewalTasks(TODAY)).toBe(0);
    const [task] = await listTasks({ status: "OPEN", limit: 10 });
    expect(task).toMatchObject({
      title: "Renouveler le permis — Ada",
      driver: { id: driver.id, name: "Ada" },
      driverPaperId: id,
      dueOn: "2026-10-10",
      automatic: true,
    });

    await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "LICENCE",
        expiresOn: day("2027-10-10"),
        issuedOn: day("2026-09-27"),
      },
      manager,
      TODAY,
    );
    expect((await getTask(task!.id)).status).toBe("DONE");
  });

  it("is not opened for a driver who has left, for a licence with no term, nor for one still covering", async () => {
    const gone = await createDriver("Gone");
    await saveDriverPaper(
      { driverId: gone.id, kind: "LICENCE", expiresOn: day("2026-10-10") },
      manager,
      TODAY,
    );
    await db.driver.update({ where: { id: gone.id }, data: { status: "LEFT" } });
    const undated = await createDriver("Undated");
    await saveDriverPaper({ driverId: undated.id, kind: "LICENCE" }, manager, TODAY);
    const covered = await createDriver("Covered");
    await saveDriverPaper(
      { driverId: covered.id, kind: "LICENCE", expiresOn: day("2027-12-31") },
      manager,
      TODAY,
    );

    expect(await openRenewalTasks(TODAY)).toBe(0);
  });

  it("is left open by a licence with no term, and by an older one typed in for the record", async () => {
    const driver = await createDriver("Ada");
    await saveDriverPaper(
      { driverId: driver.id, kind: "LICENCE", expiresOn: day("2026-10-10") },
      manager,
      TODAY,
    );
    await openRenewalTasks(TODAY);
    const [renewal] = await listTasks({ status: "OPEN", limit: 10 });

    await saveDriverPaper({ driverId: driver.id, kind: "LICENCE" }, manager, TODAY);
    expect((await getTask(renewal!.id)).status).toBe("OPEN");

    await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "LICENCE",
        issuedOn: day("2024-10-10"),
        expiresOn: day("2025-10-10"),
      },
      manager,
      TODAY,
    );
    expect((await getTask(renewal!.id)).status).toBe("OPEN");
  });
});
