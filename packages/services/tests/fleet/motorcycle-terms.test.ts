import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { recordRevenue } from "../../src/documents/revenues";
import { termsHistory } from "../../src/fleet/motorcycle-terms";
import {
  type UpsertMotorcycleInput,
  getMotorcycle,
  listMotorcycles,
  upsertMotorcycle,
} from "../../src/fleet/motorcycles";
import { performanceReport } from "../../src/reporting/performance";
import {
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * What a day of a motorcycle is worth, from a day: its daily target and its
 * maintenance share. A change says from when, so a closed period keeps the
 * target it was asked for, and a day typed late is judged by its own day's.
 */

const day = toBusinessDay;
// Monday 7 to Friday 11 September 2026.
const MONDAY = day("2026-09-07");
const TUESDAY = day("2026-09-08");
const THURSDAY = day("2026-09-10");
const FRIDAY = day("2026-09-11");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const record = (fields: Partial<UpsertMotorcycleInput> = {}): UpsertMotorcycleInput => ({
  number: 4,
  make: "Test",
  model: null,
  plate: null,
  status: "ACTIVE",
  acquiredOn: day("2026-01-01"),
  enteredServiceOn: day("2026-01-05"),
  leftServiceOn: null,
  purchasePrice: 500_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  notes: null,
  ...fields,
});

/** Change terms the way the product does: the motorcycle form with `termsFrom`. */
async function setTerms(
  motorcycleId: string,
  fields: {
    startsOn: ReturnType<typeof day>;
    dailyTarget: number;
    maintenanceShare: number;
    reason: string;
  },
  actor: Actor = manager,
) {
  const current = await getMotorcycle(motorcycleId, TODAY);
  const result = await upsertMotorcycle(
    {
      id: motorcycleId,
      number: current.number,
      make: current.make,
      model: current.model,
      plate: current.plate,
      status: current.status,
      acquiredOn: current.acquiredOn,
      enteredServiceOn: current.enteredServiceOn,
      leftServiceOn: current.leftServiceOn,
      purchasePrice: current.purchasePrice,
      dailyTarget: fields.dailyTarget,
      maintenanceShare: fields.maintenanceShare,
      notes: current.notes,
      termsFrom: fields.startsOn,
      reason: fields.reason,
    },
    actor,
    TODAY,
  );
  const [latest] = await termsHistory(motorcycleId);
  return { id: latest!.id, motorcycleId: result.id };
}

describe("a motorcycle's first terms", () => {
  it("start the day it entered service, written with it", async () => {
    const { id } = await upsertMotorcycle(record(), manager, TODAY);
    const [first] = await termsHistory(id);
    expect(first).toMatchObject({
      startsOn: "2026-01-05",
      dailyTarget: 6_000,
      maintenanceShare: 1_000,
    });
    expect((await trailOf("MotorcycleTerms", first!.id)).map((event) => event.action)).toEqual([
      "CREATE",
    ]);
  });

  it("start the day it was bought, for one not yet on the road", async () => {
    const { id } = await upsertMotorcycle(record({ enteredServiceOn: null }), manager, TODAY);
    expect((await termsHistory(id))[0]?.startsOn).toBe("2026-01-01");
  });
});

describe("setting the terms from a day", () => {
  it("judges each day's takings against the terms of that day, not today's", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const { id } = await setTerms(motorcycle.id, {
      startsOn: THURSDAY,
      dailyTarget: 7_000,
      maintenanceShare: 1_500,
      reason: "A busier route",
    });
    expect(
      (await trailOf("MotorcycleTerms", id)).map((event) => [event.action, event.reason]),
    ).toEqual([["CREATE", "A busier route"]]);

    const takings = (date: typeof MONDAY, amount: number) =>
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date,
          amount,
          type: "FULL_DAY",
        },
        manager,
      );
    const before = await takings(TUESDAY, 6_000);
    expect(before.revenue).toMatchObject({
      type: "FULL_DAY",
      target: 6_000,
      maintenanceShare: 1_000,
    });
    // Short of the new target, and so owing a reason.
    await expect(takings(THURSDAY, 6_000)).rejects.toMatchObject({
      messageKey: "validation.shortfallNeedsReason",
      params: { target: 7_000 },
    });
    const after = await takings(FRIDAY, 7_000);
    expect(after.revenue).toMatchObject({ target: 7_000, maintenanceShare: 1_500 });
  });

  it("corrects the terms from the same day in place, and a revert puts them back", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const set = (dailyTarget: number, reason: string) =>
      setTerms(motorcycle.id, {
        startsOn: THURSDAY,
        dailyTarget,
        maintenanceShare: 1_000,
        reason,
      });
    const { id } = await set(7_000, "raised");
    expect((await set(7_500, "raised a little more")).id).toBe(id);
    await set(7_500, "the same again");

    const trail = await trailOf("MotorcycleTerms", id);
    expect(trail.map((event) => [event.action, event.reason])).toEqual([
      ["CREATE", "raised"],
      ["UPDATE", "raised a little more"],
    ]);
    await revertChange(trail[1]!.id, "seven thousand", manager);
    expect((await termsHistory(motorcycle.id))[0]).toMatchObject({
      startsOn: THURSDAY,
      dailyTarget: 7_000,
    });
  });

  it("may be set ahead, as a plan nobody is asked for until its day", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await setTerms(motorcycle.id, {
      startsOn: addDays(TODAY, 7),
      dailyTarget: 8_000,
      maintenanceShare: 1_000,
      reason: "from next week",
    });
    expect((await listMotorcycles({ limit: 10 }, TODAY))[0]?.dailyTarget).toBe(6_000);
    expect((await listMotorcycles({ limit: 10 }, addDays(TODAY, 7)))[0]?.dailyTarget).toBe(8_000);
    expect((await getMotorcycle(motorcycle.id, TODAY)).terms).toHaveLength(2);
  });

  it("asks why, is a manager's to set, and names a motorcycle that is not there", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const terms = {
      startsOn: THURSDAY,
      dailyTarget: 7_000,
      maintenanceShare: 1_000,
    };
    await expect(setTerms(motorcycle.id, { ...terms, reason: "" })).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    await expect(
      setTerms(motorcycle.id, { ...terms, reason: "raise" }, await createPartner()),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    await expect(
      upsertMotorcycle(
        {
          ...record({
            id: "00000000-0000-7000-8000-00000000abcd",
            dailyTarget: 7_000,
            termsFrom: THURSDAY,
            reason: "raise",
          }),
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "motorcycle.one" } });
    expect(await db.motorcycleTerms.count()).toBe(1);
  });
});

describe("the motorcycle's form", () => {
  it("writes terms from today only when its figures differ from today's", async () => {
    const { id } = await upsertMotorcycle(record(), manager, TODAY);
    await createRider(id);
    await upsertMotorcycle(
      record({ id, plate: "AB-123-CD", reason: "plate fitted" }),
      manager,
      TODAY,
    );
    expect(await termsHistory(id)).toHaveLength(1);

    await upsertMotorcycle(
      record({ id, dailyTarget: 7_000, reason: "a busier route" }),
      manager,
      TODAY,
    );
    const [raised, first] = await termsHistory(id);
    expect(raised).toMatchObject({ startsOn: TODAY, dailyTarget: 7_000, maintenanceShare: 1_000 });
    expect(first?.dailyTarget).toBe(6_000);
    expect((await trailOf("MotorcycleTerms", raised!.id))[0]).toMatchObject({
      action: "CREATE",
      reason: "a busier route",
    });

    // A week already worked keeps the target it was asked for.
    const { overall } = await performanceReport(MONDAY, FRIDAY);
    expect(overall).toMatchObject({ unrecordedDays: 5, grossTarget: 5 * 6_000 });
  });
});
