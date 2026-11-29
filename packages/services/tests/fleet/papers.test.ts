import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_FLEET_SETTINGS,
  addDays,
  businessDayToDate,
  type BusinessDay,
  toBusinessDay,
} from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import {
  fleetPaperAlerts,
  listPapers,
  paperBook,
  paperStates,
  savePaper,
} from "../../src/fleet/papers";
import {
  asOwner,
  createManager,
  createMotorcycle,
  db,
  firstTerms,
  literal,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import { onDatabaseClock, TODAY } from "../support/clock";

/**
 * The papers a motorcycle rides under.
 *
 * What matters is that the books can say, for every motorcycle on the road,
 * whether it is insured today — and that nothing recorded about a paper can
 * quietly disappear: a renewal adds a row, a correction says why.
 */

let manager: Actor;
let managerId: string;
/** The fleet's day in every test here: the suite's (`support/clock.ts`). */
const today = TODAY;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

const insurance = (
  motorcycleId: string,
  expiresOn: BusinessDay | null,
  issuedOn: BusinessDay | null = null,
) =>
  ({
    motorcycleId,
    kind: "INSURANCE",
    label: null,
    issuedOn,
    expiresOn,
    reference: null,
    notes: null,
  }) as const;

describe("recording a paper", () => {
  it("writes it with a CREATE event and no reason asked", async () => {
    const motorcycle = await createMotorcycle();
    const { id } = await savePaper(
      {
        ...insurance(motorcycle.id, addDays(today, 300), toBusinessDay("2026-01-05")),
        reference: "POL-42",
      },
      manager,
      TODAY,
    );

    const [paper] = await listPapers(motorcycle.id, 50);
    expect(paper).toMatchObject({
      id,
      motorcycleId: motorcycle.id,
      kind: "INSURANCE",
      label: null,
      issuedOn: toBusinessDay("2026-01-05"),
      expiresOn: addDays(today, 300),
      reference: "POL-42",
    });
    const [event] = await trailOf("MotorcyclePaper", id);
    expect(event).toMatchObject({ action: "CREATE", entityId: id, reason: null });
    expect(event?.actor?.id).toBe(managerId);
  });

  it("refuses an issue date the fleet has not reached, by field, and takes a future expiry", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      savePaper(insurance(motorcycle.id, addDays(today, 365), addDays(today, 1)), manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { field: "issuedOn" },
    });
    await expect(
      savePaper(insurance(motorcycle.id, addDays(today, 365), today), manager, TODAY),
    ).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("refuses a paper for a motorcycle that does not exist", async () => {
    await expect(
      savePaper(insurance("00000000-0000-7000-8000-000000000000", null), manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND", params: { what: "motorcycle.one" } });
  });

  it("keeps a label only for a paper of no named kind", async () => {
    const motorcycle = await createMotorcycle();
    await savePaper({ ...insurance(motorcycle.id, null), label: "typed anyway" }, manager, TODAY);
    await savePaper(
      { ...insurance(motorcycle.id, null), kind: "OTHER", label: "Licence de transport" },
      manager,
      TODAY,
    );
    const papers = await listPapers(motorcycle.id, 50);
    expect(papers.map((paper) => [paper.kind, paper.label])).toEqual([
      ["INSURANCE", null],
      ["OTHER", "Licence de transport"],
    ]);
  });
});

describe("correcting a paper", () => {
  it("needs a reason, and leaves an UPDATE event with both states under the paper's lineage", async () => {
    const motorcycle = await createMotorcycle();
    const { id } = await savePaper(insurance(motorcycle.id, addDays(today, 10)), manager, TODAY);

    await expect(
      savePaper({ ...insurance(motorcycle.id, addDays(today, 375)), id }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });

    await savePaper(
      { ...insurance(motorcycle.id, addDays(today, 375)), id, reason: "renewed, same policy" },
      manager,
      TODAY,
    );
    const [paper] = await listPapers(motorcycle.id, 50);
    expect(paper?.expiresOn).toBe(addDays(today, 375));

    const events = await trailOf("MotorcyclePaper", id);
    expect(events.map((event) => event.action)).toEqual(["CREATE", "UPDATE"]);
    expect(events[1]).toMatchObject({
      reason: "renewed, same policy",
      lineageId: id,
      before: expect.objectContaining({
        expiresOn: businessDayToDate(addDays(today, 10)).toISOString(),
      }),
      after: expect.objectContaining({
        expiresOn: businessDayToDate(addDays(today, 375)).toISOString(),
      }),
    });
  });

  it("refuses to move a paper to another motorcycle, and to correct one that is not there", async () => {
    const first = await createMotorcycle({ number: 1 });
    const second = await createMotorcycle({ number: 2 });
    const { id } = await savePaper(insurance(first.id, null), manager, TODAY);

    await expect(
      savePaper({ ...insurance(second.id, null), id, reason: "wrong motorcycle" }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "errors.INVALID_INPUT" });
    await expect(
      savePaper(
        { ...insurance(first.id, null), id: "00000000-0000-7000-8000-000000000000", reason: "x" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND", params: { what: "paper.one" } });
  });

  it("is reverted by a new write, audited as REVERT", async () => {
    const motorcycle = await createMotorcycle();
    const { id } = await savePaper(insurance(motorcycle.id, addDays(today, 10)), manager, TODAY);
    await savePaper(
      { ...insurance(motorcycle.id, addDays(today, 375)), id, reason: "typed the wrong year" },
      manager,
      TODAY,
    );
    const update = (await trailOf("MotorcyclePaper", id)).find(
      (event) => event.action === "UPDATE",
    );

    await revertChange(update!.id, "it was right the first time", manager);

    const [paper] = await listPapers(motorcycle.id, 50);
    expect(paper?.expiresOn).toBe(addDays(today, 10));
    const actions = (await trailOf("MotorcyclePaper", id)).map((event) => event.action);
    expect(actions).toEqual(["CREATE", "UPDATE", "REVERT"]);
  });
});

describe("the database's own rules on a paper", () => {
  const written = (motorcycleId: string, data: Record<string, unknown>) =>
    db.motorcyclePaper.create({
      data: { motorcycleId, kind: "INSURANCE", ...data },
    });

  it("refuses a kind the fleet does not know", async () => {
    const motorcycle = await createMotorcycle();
    await expect(written(motorcycle.id, { kind: "LICENCE" })).rejects.toThrow(/kind_known/);
  });

  it("refuses a paper of no named kind without a label, or with a blank one", async () => {
    const motorcycle = await createMotorcycle();
    await expect(written(motorcycle.id, { kind: "OTHER" })).rejects.toThrow(/other_is_labelled/);
    await expect(written(motorcycle.id, { kind: "OTHER", label: "  " })).rejects.toThrow(
      /other_is_labelled|label_not_blank/,
    );
  });

  it("refuses a term that ends before it starts, and a blank reference", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      written(motorcycle.id, {
        issuedOn: businessDayToDate(toBusinessDay("2026-06-01")),
        expiresOn: businessDayToDate(toBusinessDay("2026-05-31")),
      }),
    ).rejects.toThrow(/term_is_coherent/);
    await expect(written(motorcycle.id, { reference: " " })).rejects.toThrow(/reference_not_blank/);
  });

  it("never lets the application delete a paper, and keeps the moment it was recorded", async () => {
    // The stamp is the database's own clock, compared with the application's.
    await onDatabaseClock();
    const motorcycle = await createMotorcycle();
    const { id } = await savePaper(insurance(motorcycle.id, null), manager, TODAY);
    await expect(db.motorcyclePaper.delete({ where: { id } })).rejects.toThrow(
      /permission denied/i,
    );

    const before = await db.motorcyclePaper.findUniqueOrThrow({ where: { id } });
    await asOwner(
      `UPDATE motorcycle_papers SET "createdAt" = '2000-01-01', reference = 'X' WHERE id = ${literal(id)}`,
    );
    const after = await db.motorcyclePaper.findUniqueOrThrow({ where: { id } });
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });
});

describe("what covers the fleet", () => {
  it("reads each kind from the paper expiring last, and expects an insurance of every motorcycle", () => {
    const states = paperStates(
      [
        {
          id: "a",
          motorcycleId: "m",
          kind: "INSURANCE",
          label: null,
          issuedOn: null,
          expiresOn: addDays(today, -10),
          reference: null,
          notes: null,
        },
        {
          id: "b",
          motorcycleId: "m",
          kind: "INSURANCE",
          label: null,
          issuedOn: null,
          expiresOn: addDays(today, 355),
          reference: null,
          notes: null,
        },
        {
          id: "c",
          motorcycleId: "m",
          kind: "REGISTRATION",
          label: null,
          issuedOn: null,
          expiresOn: null,
          reference: null,
          notes: null,
        },
      ],
      today,
      DEFAULT_FLEET_SETTINGS,
    );
    expect(states).toEqual([
      {
        kind: "INSURANCE",
        status: "VALID",
        expiresOn: addDays(today, 355),
        paperId: "b",
        label: null,
      },
      { kind: "REGISTRATION", status: "UNKNOWN", expiresOn: null, paperId: "c", label: null },
    ]);
    expect(paperStates([], today, DEFAULT_FLEET_SETTINGS)).toEqual([
      { kind: "INSURANCE", status: "UNKNOWN", expiresOn: null, paperId: null, label: null },
    ]);
  });

  it("files every paper once: the one in force per kind, or among those it replaced", () => {
    const paper = (id: string, expiresOn: BusinessDay | null) => ({
      id,
      motorcycleId: "m",
      kind: "INSURANCE" as const,
      label: null,
      issuedOn: null,
      expiresOn,
      reference: null,
      notes: null,
    });
    const book = paperBook(
      [paper("renewed", addDays(today, 355)), paper("lapsed", addDays(today, -10))],
      today,
      DEFAULT_FLEET_SETTINGS,
    );
    expect(book.current.map((state) => state.paperId)).toEqual(["renewed"]);
    expect(book.earlier).toEqual([
      {
        kind: "INSURANCE",
        status: "EXPIRED",
        expiresOn: addDays(today, -10),
        paperId: "lapsed",
        label: null,
      },
    ]);
  });

  it("alerts on the road only: expired, then no insurance known, then expiring", async () => {
    // On the road, insurance running out in ten days.
    const expiring = await createMotorcycle({ number: 1 });
    await savePaper(insurance(expiring.id, addDays(today, 10)), manager, TODAY);
    // On the road, insured until last week.
    const expired = await createMotorcycle({ number: 2 });
    await savePaper(insurance(expired.id, addDays(today, -7)), manager, TODAY);
    // On the road, nothing recorded — and a registration with no term, which
    // is not a worry of its own.
    const uninsured = await createMotorcycle({ number: 3 });
    await savePaper({ ...insurance(uninsured.id, null), kind: "REGISTRATION" }, manager, TODAY);
    // Renewed: the old certificate stays, the new one speaks.
    const renewed = await createMotorcycle({ number: 4 });
    await savePaper(insurance(renewed.id, addDays(today, -1)), manager, TODAY);
    await savePaper(insurance(renewed.id, addDays(today, 364)), manager, TODAY);
    // Bought, papers pending, not yet on the road.
    const pending = await db.motorcycle.create({
      data: {
        number: 5,
        make: "Test",
        acquiredOn: businessDayToDate(today),
        purchasePrice: 500_000,
        terms: firstTerms(),
      },
    });
    // Gone: sold last month, uninsured since.
    await db.motorcycle.create({
      data: {
        number: 6,
        make: "Test",
        status: "SOLD",
        acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
        enteredServiceOn: businessDayToDate(toBusinessDay("2026-01-05")),
        leftServiceOn: businessDayToDate(addDays(today, -30)),
        purchasePrice: 500_000,
        terms: firstTerms(),
      },
    });

    const alerts = await fleetPaperAlerts(today);
    expect(alerts.map((alert) => [alert.number, alert.kind, alert.status])).toEqual([
      [2, "INSURANCE", "EXPIRED"],
      [3, "INSURANCE", "UNKNOWN"],
      [1, "INSURANCE", "EXPIRING"],
    ]);
    expect(alerts[0]?.expiresOn).toBe(addDays(today, -7));
    expect(alerts[1]?.paperId).toBeNull();

    const statesOf = async (motorcycleId: string) =>
      paperStates(await listPapers(motorcycleId, 50), today, DEFAULT_FLEET_SETTINGS);
    expect(await statesOf(renewed.id)).toEqual([
      expect.objectContaining({
        kind: "INSURANCE",
        status: "VALID",
        expiresOn: addDays(today, 364),
      }),
    ]);
    expect(await statesOf(pending.id)).toEqual([
      expect.objectContaining({ kind: "INSURANCE", status: "UNKNOWN", paperId: null }),
    ]);
    expect((await statesOf(uninsured.id)).map((state) => state.kind)).toEqual([
      "INSURANCE",
      "REGISTRATION",
    ]);
  });

  it("lists a motorcycle's papers by kind, latest term first", async () => {
    const motorcycle = await createMotorcycle();
    await savePaper({ ...insurance(motorcycle.id, null), kind: "ROAD_TAX" }, manager, TODAY);
    await savePaper(insurance(motorcycle.id, addDays(today, -1)), manager, TODAY);
    await savePaper(insurance(motorcycle.id, addDays(today, 364)), manager, TODAY);
    await savePaper(insurance(motorcycle.id, null), manager, TODAY);

    const papers = await listPapers(motorcycle.id, 50);
    expect(papers.map((paper) => [paper.kind, paper.expiresOn])).toEqual([
      ["INSURANCE", addDays(today, 364)],
      ["INSURANCE", addDays(today, -1)],
      ["INSURANCE", null],
      ["ROAD_TAX", null],
    ]);
  });

  it("alerts within the window and on the papers the settings name", async () => {
    // Insured for ten more days, and no registration recorded.
    const motorcycle = await createMotorcycle({ number: 1 });
    await savePaper(insurance(motorcycle.id, addDays(today, 10)), manager, TODAY);
    expect((await fleetPaperAlerts(today)).map((alert) => [alert.kind, alert.status])).toEqual([
      ["INSURANCE", "EXPIRING"],
    ]);

    await updateFleetSettings(
      {
        paperWarningDays: 7,
        expectedPaperKinds: ["INSURANCE", "REGISTRATION"],
        reason: "the registration is checked on the road",
      },
      manager,
    );
    expect((await fleetPaperAlerts(today)).map((alert) => [alert.kind, alert.status])).toEqual([
      ["REGISTRATION", "UNKNOWN"],
    ]);
  });
});
