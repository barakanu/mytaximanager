import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessDayToDate, toBusinessDay, type BusinessDay } from "@mtm/domain";
import { DEFAULT_LOCALE, createTranslator, toSupportedLocale } from "@mtm/platform/i18n";
import { spokenDay } from "../../src/notifications/delivery";
import { DeliveryIncompleteError } from "../../src/notifications/job-outcome";
import { useEmailTransportForTests } from "../../src/notifications/email";
import { usePushSenderForTests } from "../../src/notifications/push";
import {
  remindFleetAttention,
  remindMissingRevenue,
  remindOverdueDebts,
} from "../../src/notifications/reminders";
import {
  createMotorcycle,
  createRider,
  createUser,
  db,
  resetDatabase,
  takings,
  writtenDebt,
  writtenRepayment,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";
import { TODAY, clockAt } from "../support/clock";

/**
 * The managers' nudges: who they reach, what they say, and what happens when a
 * channel refuses.
 *
 * Push goes through a stub sender, mail through a relay that records
 * (`Mailbox`). What each says is built here from the catalogue in the
 * manager's language, so the test holds the job to its keys and arguments
 * rather than to one wording; `weekly-digest.test.ts` pins the wording once
 * per language.
 */

const PAST_DAY = toBusinessDay("2026-09-07");
const READER = toSupportedLocale(DEFAULT_LOCALE);

let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  useEmailTransportForTests(mailbox.transport());
});

/** A manager with a mailbox and one registered phone. */
async function managerWithAPhone() {
  const manager = await createUser({ role: "MANAGER", email: "manager@test.local" });
  await db.pushSubscription.create({
    data: { userId: manager.id, endpoint: "https://push.example.com/d", p256dh: "k", auth: "a" },
  });
  return manager;
}

/**
 * A motorcycle somebody rides: its days are due, and a day without its
 * takings is missing. One nobody rides owes a loss, not an entry.
 */
async function ridden(motorcycle: Parameters<typeof createMotorcycle>[0]) {
  const created = await createMotorcycle(motorcycle);
  await createRider(created.id, `Rider ${created.number}`);
  return created;
}

/** A push service that is down: every send fails with a status that may pass. */
function pushServiceDown(): void {
  usePushSenderForTests(async () => {
    throw Object.assign(new Error("push service unavailable"), { statusCode: 503 });
  });
}

/** The evening message about a past day's missing takings, in the reader's words. */
async function missingOn(day: BusinessDay, count: number) {
  const t = await createTranslator(READER, "notifications");
  return {
    title: t("missingEntryTitle"),
    body: t("missingEntryBodyOn", { count, date: spokenDay(day, READER) }),
  };
}

describe("the evening reminder of missing takings", () => {
  it("names the day when catching up on an evening already past, by push", async () => {
    const manager = await managerWithAPhone();
    const payloads: { title: string; body: string; url: string }[] = [];
    usePushSenderForTests(async (_subscription, payload) => {
      payloads.push(JSON.parse(payload) as { title: string; body: string; url: string });
    });
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });

    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({
      recipients: 1,
      details: { missing: 1, delivery: "complete" },
    });

    expect(payloads).toEqual([
      { ...(await missingOn(PAST_DAY, 1)), url: `/today?day=${PAST_DAY}` },
    ]);
    // Push reached them: no email as well.
    expect(mailbox.sent).toEqual([]);
    expect(await db.notificationDelivery.findMany()).toMatchObject([
      { jobName: "remind-missing-revenue", userId: manager.id, channel: "PUSH" },
    ]);

    // A retry of the same evening does not buzz the phone again.
    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({
      recipients: 0,
      details: { alreadyDelivered: 1 },
    });
    expect(payloads).toHaveLength(1);
  });

  it("opens the bare entry screen from a same-evening push", async () => {
    await managerWithAPhone();
    const urls: string[] = [];
    usePushSenderForTests(async (_subscription, payload) => {
      urls.push((JSON.parse(payload) as { url: string }).url);
    });
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });
    // A Friday evening in UTC+1: the suite's own day is a Sunday, the
    // driver's, when the reminder has nothing to say.
    clockAt("2026-09-25T18:30:00Z");
    const today = toBusinessDay("2026-09-25");

    await expect(remindMissingRevenue()).resolves.toMatchObject({ day: today, recipients: 1 });

    // The push is tapped while it is still today, possibly with no network,
    // and the bare path is the one page the device keeps for that.
    expect(urls).toEqual(["/today"]);
  });

  it("falls back to email when push does not get through", async () => {
    await managerWithAPhone();
    pushServiceDown();
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });

    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({ recipients: 1 });
    const { title, body } = await missingOn(PAST_DAY, 1);
    expect(mailbox.sent).toEqual([{ to: ["manager@test.local"], subject: title, text: body }]);
  });

  it("fails, so it is retried, when every channel refuses", async () => {
    await managerWithAPhone();
    pushServiceDown();
    mailbox.refused.add("manager@test.local");
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });

    const failure = await remindMissingRevenue(PAST_DAY).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DeliveryIncompleteError);
    expect((failure as DeliveryIncompleteError).outcome.details).toMatchObject({
      delivery: "none",
      failed: 1,
    });

    // With no mail server at all, a push that failed is still a failure.
    vi.stubEnv("SMTP_HOST", undefined);
    await expect(remindMissingRevenue(PAST_DAY)).rejects.toBeInstanceOf(DeliveryIncompleteError);
  });

  it("does not fail for a manager there is no way to reach", async () => {
    await createUser({ role: "MANAGER", username: "noether" });
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });

    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({
      recipients: 0,
      details: { unreachable: 1, delivery: "complete" },
    });
  });

  it("names no motorcycle nobody rides, and none at the garage", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await createMotorcycle({ number: 1, enteredServiceOn: "2026-09-01" });
    const atTheGarage = await ridden({ number: 2, enteredServiceOn: "2026-09-01" });
    await db.motorcycleStandDown.create({
      data: {
        motorcycleId: atTheGarage.id,
        startsOn: businessDayToDate(toBusinessDay("2026-09-04")),
        reason: "REPAIR",
      },
    });

    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({
      recipients: 0,
      details: { missing: 0 },
    });
    expect(mailbox.sent).toEqual([]);
  });

  it("stays silent when every operable motorcycle has an entry", async () => {
    const manager = await managerWithAPhone();
    const motorcycle = await ridden({ number: 1, enteredServiceOn: PAST_DAY });
    await takings(manager, motorcycle.id, PAST_DAY);

    await expect(remindMissingRevenue(PAST_DAY)).resolves.toMatchObject({
      job: "remind-missing-revenue",
      recipients: 0,
      details: { missing: 0 },
    });
    expect(mailbox.sent).toEqual([]);
  });
});

describe("the evening reminder of overdue debts", () => {
  it("counts only debts still open and past due", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    const owed = (dueOn: string | null) =>
      writtenDebt({ date: "2026-08-01", amount: 10_000, dueOn });
    await owed("2026-08-15");
    await owed("2026-09-30");
    await owed(null);
    const settled = await owed("2026-08-15");
    await writtenRepayment({ debtId: settled.id, date: "2026-09-01", amount: 10_000 });

    await expect(remindOverdueDebts(PAST_DAY)).resolves.toMatchObject({
      recipients: 1,
      details: { overdue: 1 },
    });
    const t = await createTranslator(READER, "notifications");
    expect(mailbox.sent).toEqual([
      {
        to: ["manager@test.local"],
        subject: t("overdueDebtTitle"),
        text: t("overdueDebtBody", { count: 1 }),
      },
    ]);
  });

  it("stays silent when no debt is overdue", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await writtenDebt({ date: PAST_DAY, amount: 10_000, dueOn: "2026-09-30" });

    await expect(remindOverdueDebts(PAST_DAY)).resolves.toMatchObject({
      job: "remind-overdue-debts",
      recipients: 0,
      details: { overdue: 0 },
    });
    expect(mailbox.sent).toEqual([]);
  });
});

describe("a day the week in force does not make due", () => {
  it("has every reminder say it had nothing to say, and why", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });
    await writtenDebt({ date: "2026-08-01", amount: 10_000, dueOn: "2026-08-15" });
    await db.task.create({ data: { title: "Late", dueOn: businessDayToDate(PAST_DAY) } });
    // The suite's day is a Sunday: the driver's, in the week it is seeded with.
    for (const remind of [remindMissingRevenue, remindOverdueDebts, remindFleetAttention]) {
      await expect(remind(TODAY)).resolves.toMatchObject({
        day: TODAY,
        recipients: 0,
        details: { offDay: "DRIVER" },
      });
    }
    expect(mailbox.sent).toEqual([]);
  });
});

describe("the morning reminder of what needs doing", () => {
  it("is silent when no task is due and no motorcycle is on the road", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      recipients: 0,
      details: { tasks: 0, motorcycles: 0 },
    });
    expect(mailbox.sent).toEqual([]);
  });

  it("counts the tasks late or due that day, and not the others", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    const task = (title: string, dueOn: string | null) =>
      db.task.create({
        data: { title, dueOn: dueOn ? businessDayToDate(toBusinessDay(dueOn)) : null },
      });
    await task("Late", "2026-09-01");
    await task("Due today", PAST_DAY);
    await task("Later", "2026-09-30");
    await task("Undated", null);

    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      recipients: 1,
      details: { tasks: 2, motorcycles: 0 },
    });
    const t = await createTranslator(READER, "notifications");
    expect(mailbox.sent).toEqual([
      {
        to: ["manager@test.local"],
        subject: t("attentionTitle"),
        text: t("attentionTasks", { count: 2 }),
      },
    ]);
  });

  it("names the motorcycles on the road with a paper expired or missing", async () => {
    // A motorcycle can ride for weeks uninsured with nothing saying so: one on
    // the road with no papers recorded at all is the case this line exists for.
    // The rider of motorcycle 1 is the same hole for a licence: expected, and
    // not on file.
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await ridden({ number: 1, enteredServiceOn: "2026-09-01" });
    await createMotorcycle({ number: 2, enteredServiceOn: "2026-09-01" });
    // Not on the road yet: its papers are nobody's worry today.
    await createMotorcycle({ number: 3, enteredServiceOn: "2026-10-01" });

    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      recipients: 1,
      details: { tasks: 0, motorcycles: 2, drivers: 1 },
    });
    const t = await createTranslator(READER, "notifications");
    expect(mailbox.sent).toEqual([
      {
        to: ["manager@test.local"],
        subject: t("attentionTitle"),
        text: [t("attentionPapers", { count: 2 }), t("attentionDriverPapers", { count: 1 })].join(
          " ",
        ),
      },
    ]);
  });

  it("opens the renewal of an insurance running out before it counts, once", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    const motorcycle = await createMotorcycle({ number: 1, enteredServiceOn: "2026-09-01" });
    await db.motorcyclePaper.create({
      data: {
        motorcycleId: motorcycle.id,
        kind: "INSURANCE",
        expiresOn: businessDayToDate(PAST_DAY),
      },
    });

    // The renewal is due the day the paper runs out: today, and counted.
    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      details: { tasks: 1, motorcycles: 1, renewals: 1 },
    });
    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      details: { tasks: 1, renewals: 0 },
    });
    expect(await db.task.count({ where: { automatic: true } })).toBe(1);
  });

  it("does not count the tasks of a motorcycle gone from the fleet", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    const gone = await createMotorcycle({ number: 1, enteredServiceOn: "2026-09-01" });
    await db.motorcycle.update({
      where: { id: gone.id },
      data: { leftServiceOn: businessDayToDate(toBusinessDay("2026-09-05")) },
    });
    await db.task.create({
      data: { title: "Service", motorcycleId: gone.id, dueOn: businessDayToDate(PAST_DAY) },
    });

    await expect(remindFleetAttention(PAST_DAY)).resolves.toMatchObject({
      recipients: 0,
      details: { tasks: 0, motorcycles: 0 },
    });
  });
});
