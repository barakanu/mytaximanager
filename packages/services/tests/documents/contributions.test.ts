import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { contributionPolicy } from "../../src/documents/contribution-policy";
import {
  correctContribution,
  listContributions,
  recordContribution,
} from "../../src/documents/contributions";
import type { Actor } from "../../src/shared/actor";
import { createManager, createPartner, db, mutationId, resetDatabase } from "../support/helpers";

/**
 * Capital sent in by a partner: who may write it, whom it may name, and how it
 * is listed.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const contribution = (partnerId: string, amount = 100_000) => ({
  clientMutationId: mutationId(),
  date: DAY,
  partnerId,
  amount,
});

describe("a partner's own money", () => {
  it("is corrected by its partner, and not by another partner naming themselves", async () => {
    const curie = await createPartner("curie@test.local");
    const noether = await createPartner("noether@test.local");
    const { contribution: hers } = await recordContribution(contribution(curie.id), curie);

    await expect(
      correctContribution(hers.id, contribution(noether.id, 90_000), "mine, in fact", noether),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(
      (await db.contribution.findUniqueOrThrow({ where: { id: hers.id } })).voidedAt,
    ).toBeNull();
    expect(await db.contribution.count()).toBe(1);
    const denied = await db.auditEvent.findFirst({
      where: { action: "AUTHORIZATION_DENIED", actorId: noether.id },
      select: { after: true },
      orderBy: { occurredAt: "desc" },
    });
    expect(denied?.after).toMatchObject({ gate: "contribution-partner" });

    const { contribution: corrected } = await correctContribution(
      hers.id,
      contribution(curie.id, 90_000),
      "fees came off",
      curie,
    );
    expect(corrected).toMatchObject({ amount: 90_000, correctsId: hers.id });
  });

  it("names a partner who exists", async () => {
    await expect(
      recordContribution(contribution("00000000-0000-7000-8000-000000000009"), manager),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "contribution.partner" } });
  });

  it("names a partner, never the manager's own account", async () => {
    await expect(recordContribution(contribution(manager.id), manager)).rejects.toMatchObject({
      messageKey: "contribution.notAPartner",
    });
  });
});

describe("listing contributions", () => {
  it("orders those of one day by when they were written, newest first, and pages through each once", async () => {
    const partner = await createPartner();
    const written: string[] = [];
    for (const amount of [10_000, 20_000, 30_000, 40_000, 50_000]) {
      const { contribution: row } = await recordContribution(
        contribution(partner.id, amount),
        manager,
      );
      written.push(row.id);
    }

    const all = await listContributions({ limit: 10 });
    expect(all.map((row) => row.id)).toEqual([...written].reverse());

    const first = await listContributions({ limit: 2 });
    const second = await listContributions({ limit: 2, cursor: first.at(-1)!.id });
    const third = await listContributions({ limit: 2, cursor: second.at(-1)!.id });
    expect([...first, ...second, ...third].map((row) => row.id)).toEqual(all.map((row) => row.id));
    expect(
      (await listContributions({ limit: 10, through: second.at(-1)!.id })).map((row) => row.id),
    ).toEqual([...first, ...second].map((row) => row.id));
  });
});

describe("what the capital screen offers its reader", () => {
  const partners = [{ id: "curie" }, { id: "noether" }];
  const contributors = [{ partnerId: "curie" }];

  it("offers the apport form only when the writer would take one from the reader", () => {
    const managerActor: Actor = { id: "manager", role: "MANAGER", fleetId: LEGACY_FLEET_ID };
    expect(contributionPolicy(managerActor, partners, []).mayContribute).toBe(true);
    expect(contributionPolicy(managerActor, [], []).mayContribute).toBe(false);
    expect(
      contributionPolicy({ id: "curie", role: "PARTNER", fleetId: LEGACY_FLEET_ID }, partners, [])
        .mayContribute,
    ).toBe(true);
    // A partner no longer among the active partners has nobody to record for.
    expect(
      contributionPolicy({ id: "bohr", role: "PARTNER", fleetId: LEGACY_FLEET_ID }, partners, [])
        .mayContribute,
    ).toBe(false);
  });

  it("leads with a partner's own position, and shows a manager's only once they contributed", () => {
    const policy = (actor: Actor) => contributionPolicy(actor, partners, contributors).ownPosition;
    expect(policy({ id: "noether", role: "PARTNER", fleetId: LEGACY_FLEET_ID })).toBe("LEAD");
    expect(policy({ id: "curie", role: "MANAGER_PARTNER", fleetId: LEGACY_FLEET_ID })).toBe("LEAD");
    expect(policy({ id: "curie", role: "MANAGER", fleetId: LEGACY_FLEET_ID })).toBe("AFTER");
    expect(policy({ id: "manager", role: "MANAGER", fleetId: LEGACY_FLEET_ID })).toBe("NONE");
  });
});
