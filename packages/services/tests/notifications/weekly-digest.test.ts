import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OPERATION,
  addDays,
  businessDayToDate,
  formatMoney,
  startOfWeek,
  toBusinessDay,
  workingDaysBetween,
} from "@mtm/domain";
import {
  DATE_TIME_FORMATS,
  DEFAULT_LOCALE,
  createTranslator,
  toSupportedLocale,
} from "@mtm/platform/i18n";
import { digestPreference, setWeeklyDigest } from "../../src/identity/preferences";
import { DeliveryIncompleteError } from "../../src/notifications/job-outcome";
import { useEmailTransportForTests } from "../../src/notifications/email";
import { sendWeeklyDigest } from "../../src/notifications/weekly-digest";
import { currentBusinessDay } from "../../src/shared/terms";
import {
  createMotorcycle,
  createRider,
  createUser,
  db,
  resetDatabase,
  takings,
  writtenExpense,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * The weekly digest: who receives it, what it says, and what happens when the
 * mail relay refuses someone.
 *
 * Mail goes through a relay that records instead of sending (`Mailbox`). The
 * wording is pinned once per language — a golden each for French and English
 * — and every other test builds the sentence it expects from the catalogue,
 * so rewording a line is a catalogue edit, not a hunt through this file.
 */

const WEEK_OF = toBusinessDay("2026-09-14"); // Monday; the digest reports 7–13 September
const WEEK_FROM = toBusinessDay("2026-09-07");
const TARGET = OPERATION.defaultDailyTarget;
const READER = toSupportedLocale(DEFAULT_LOCALE);

let mailbox: Mailbox;

// The relay is swapped per test and put back by `tests/support/reset-module-state.ts`,
// with every stubbed variable.
beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  useEmailTransportForTests(mailbox.transport());
});

/**
 * A week with one full day on motorcycle 3, a manager reading in the default
 * language and a partner reading in English, and two people it must skip.
 */
async function fleetWithAWeek() {
  const manager = await createUser({ role: "MANAGER", email: "manager@test.local" });
  const partner = await createUser({ role: "PARTNER", email: "partner@test.local", locale: "en" });
  // Signs in with a handle and has no mailbox: skipped, not a failure.
  await createUser({ role: "PARTNER", username: "lovelace" });
  // Deactivated: no longer receives anything.
  await createUser({ role: "PARTNER", email: "former@test.local", isActive: false });
  const motorcycle = await createMotorcycle({ number: 3, enteredServiceOn: WEEK_FROM });
  await createRider(motorcycle.id);
  await takings(manager, motorcycle.id, WEEK_FROM);
  return { manager, partner, motorcycle };
}

/** A figure line of the digest, as the reader's catalogue words it. */
async function figureLine(label: string, minorUnits: number): Promise<string> {
  const t = await createTranslator(READER, "notifications");
  return t("weeklyDigestFigure", {
    label,
    value: formatMoney(minorUnits, OPERATION.currency, READER),
  });
}

/** What a sentence says before its argument: for one whose argument is an instant. */
function stem(sentence: (mark: string) => string): string {
  const mark = "\u0000";
  return sentence(mark).split(mark)[0]!;
}

describe("the weekly digest, word for word", () => {
  it("reads in French to a French reader", async () => {
    await fleetWithAWeek();
    await db.user.updateMany({ data: { locale: "fr" }, where: { email: "manager@test.local" } });
    await sendWeeklyDigest(WEEK_OF);

    const [mail] = mailbox.to("manager@test.local");
    expect(mail!.subject).toBe("Bilan de la semaine 7–13 septembre 2026");
    expect(mail!.text).toContain("Semaine du lundi 7 septembre au dimanche 13 septembre 2026.");
    expect(mail!.text).toContain(
      `Encaissé\u202f: ${formatMoney(TARGET, OPERATION.currency, "fr")}`,
    );
    expect(mail!.text).toContain("Moto 3\u202f: ");
    // Both accounts: the cash box and the maintenance fund.
    expect(mail!.text).toContain(
      `Trésorerie\u202f: ${formatMoney(TARGET, OPERATION.currency, "fr")}`,
    );
  });

  it("reads in English to an English reader", async () => {
    await fleetWithAWeek();
    await sendWeeklyDigest(WEEK_OF);

    const [mail] = mailbox.to("partner@test.local");
    // `Intl` puts thin spaces around the dash in English.
    expect(mail!.subject).toMatch(/^Week summary September 7\s–\s13, 2026$/);
    expect(mail!.text).toContain(`Collected: ${formatMoney(TARGET, OPERATION.currency, "en")}`);
    expect(mail!.text).toContain("Motorcycle 3: ");
    expect(mail!.text).toMatch(/\(1 of \d+ operable days?\)/);
  });

  it("writes no raw figure, no fleet number sign, no arrow, in any language", async () => {
    await fleetWithAWeek();
    await sendWeeklyDigest(WEEK_OF);

    expect(mailbox.sent).toHaveLength(2);
    for (const mail of mailbox.sent) {
      // The old digest: raw minor units, `#3`, an arrow and a bare percent sign.
      expect(mail.text).not.toContain("#3");
      expect(mail.subject).not.toContain("→");
      expect(mail.text).not.toMatch(new RegExp(`\\b${TARGET}\\b`));
    }
  });
});

describe("the weekly digest", () => {
  it("sends each person their own email, never showing anyone else's address", async () => {
    await fleetWithAWeek();

    const outcome = await sendWeeklyDigest(WEEK_OF);

    expect(outcome).toMatchObject({
      job: "weekly-digest",
      recipients: 2,
      details: { week: WEEK_FROM, delivery: "complete", failed: 0, alreadyDelivered: 0 },
    });
    expect(mailbox.sent.map((mail) => mail.to)).toEqual([
      ["manager@test.local"],
      ["partner@test.local"],
    ]);
    for (const mail of mailbox.sent) {
      const everything = `${mail.to.join()} ${mail.subject} ${mail.text}`;
      const others = ["manager@test.local", "partner@test.local", "former@test.local"].filter(
        (address) => !mail.to.includes(address),
      );
      for (const other of others) expect(everything).not.toContain(other);
    }
  });

  it("warns about unrecorded days before the figures they make incomplete", async () => {
    await fleetWithAWeek();
    await sendWeeklyDigest(WEEK_OF);

    const [dashboard, performance] = await Promise.all([
      createTranslator(READER, "dashboard"),
      createTranslator(READER, "performance"),
    ]);
    // One day of the week's working days was recorded, on the one motorcycle.
    const workingDays = workingDaysBetween(WEEK_FROM, addDays(WEEK_FROM, 6), OPERATION.workingDays);
    const warning = dashboard("completenessWarning", { count: workingDays.length - 1 });

    const text = mailbox.to("manager@test.local")[0]!.text;
    expect(text).toContain(warning);
    expect(text.indexOf(warning)).toBeLessThan(text.indexOf(performance("actual")));
  });

  it("retries only the people it missed, and says the first try was partial", async () => {
    await fleetWithAWeek();
    mailbox.refused.add("partner@test.local");

    const failure = await sendWeeklyDigest(WEEK_OF).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DeliveryIncompleteError);
    expect((failure as DeliveryIncompleteError).outcome).toMatchObject({
      recipients: 1,
      details: { delivery: "partial", failed: 1 },
    });
    expect(mailbox.sent.map((mail) => mail.to)).toEqual([["manager@test.local"]]);

    mailbox.refused.clear();
    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({
      recipients: 1,
      details: { delivery: "complete", alreadyDelivered: 1 },
    });
    expect(mailbox.to("manager@test.local")).toHaveLength(1);
    expect(mailbox.to("partner@test.local")).toHaveLength(1);

    // Done is done: a third run sends nothing at all.
    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({
      recipients: 0,
      details: { alreadyDelivered: 2 },
    });
    expect(mailbox.sent).toHaveLength(2);
  });

  it("fails outright when the mail server refuses everyone", async () => {
    await fleetWithAWeek();
    mailbox.refused.add("manager@test.local");
    mailbox.refused.add("partner@test.local");

    const failure = await sendWeeklyDigest(WEEK_OF).catch((error: unknown) => error);
    expect((failure as DeliveryIncompleteError).outcome.details).toMatchObject({
      delivery: "none",
      failed: 2,
    });
    expect(await db.notificationDelivery.count()).toBe(0);
  });

  it("reports the same week, and the same cash, when it is caught up on Tuesday", async () => {
    const { manager, motorcycle } = await fleetWithAWeek();
    // Takings recorded on the Monday the digest was due, before it went out.
    await takings(manager, motorcycle.id, WEEK_OF);

    await sendWeeklyDigest(addDays(WEEK_OF, 1));

    const [late] = mailbox.to("manager@test.local");
    const capital = await createTranslator(READER, "capital");
    expect(late!.text).toContain(await figureLine(capital("cashOnHand"), TARGET));

    // Word for word what the Monday run said, for the week before it.
    await db.notificationDelivery.deleteMany();
    await sendWeeklyDigest(WEEK_OF);
    const [onTime] = mailbox.to("manager@test.local").slice(1);
    expect(late!.subject).toBe(onTime!.subject);
  });

  it("says what the week earned against the week before, how fresh the books are, and where to read more", async () => {
    const { manager } = await fleetWithAWeek();
    // The week before: one full day, on a motorcycle already on the road, and no expense.
    const earlier = await createMotorcycle({ number: 4, enteredServiceOn: "2026-09-01" });
    await takings(manager, earlier.id, "2026-09-04");
    await writtenExpense({ date: "2026-09-08", amount: 1_000, account: "CASH" });
    vi.stubEnv("APP_URL", "https://fleet.example.com/ignored/path");
    await sendWeeklyDigest(WEEK_OF);

    const [t, dashboard] = await Promise.all([
      createTranslator(READER, "notifications"),
      createTranslator(READER, "dashboard"),
    ]);
    const money = (amount: number, signed = false) =>
      formatMoney(amount, OPERATION.currency, READER, { signed });
    const text = mailbox.to("manager@test.local")[0]!.text;
    expect(text).toContain(
      t("weeklyDigestFigureWithChange", {
        label: t("weeklyDigestExpenses"),
        value: money(1_000),
        change: money(1_000, true),
      }),
    );
    expect(text).toContain(
      t("weeklyDigestFigureWithChange", {
        label: t("weeklyDigestResult"),
        value: money(TARGET - 1_000),
        change: money(-1_000, true),
      }),
    );
    expect(text).toContain(stem((date) => dashboard("lastEntryAt", { date })));
    expect(text).toContain(
      t("weeklyDigestLink", {
        url: `https://fleet.example.com/week?start=${WEEK_FROM}`,
      }),
    );
    expect(text).toContain(t("weeklyDigestOptOut"));
  });

  it("leaves the link out rather than guessing when the application's address does not parse", async () => {
    await fleetWithAWeek();
    vi.stubEnv("APP_URL", "not a url");
    await sendWeeklyDigest(WEEK_OF);

    const t = await createTranslator(READER, "notifications");
    const text = mailbox.to("manager@test.local")[0]!.text;
    expect(text).not.toContain(stem((url) => t("weeklyDigestLink", { url })));
    expect(text).toContain(t("weeklyDigestOptOut"));
  });

  it("is not sent to an account that turned it off", async () => {
    const { partner } = await fleetWithAWeek();
    await setWeeklyDigest(partner, false);
    expect(await digestPreference(partner)).toEqual({ weeklyDigest: false, hasEmail: true });

    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({ recipients: 1 });
    expect(mailbox.to("partner@test.local")).toHaveLength(0);
    expect(mailbox.to("manager@test.local")).toHaveLength(1);

    const trail = await db.auditEvent.findFirst({
      where: { entityType: "User", entityId: partner.id },
    });
    expect(trail).toMatchObject({ before: { weeklyDigest: true }, after: { weeklyDigest: false } });
  });

  it("is skipped, not failed, when no mail relay is configured", async () => {
    await fleetWithAWeek();
    vi.stubEnv("SMTP_HOST", undefined);
    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({
      job: "weekly-digest",
      recipients: 0,
      details: { reason: "not-configured" },
    });
  });

  it("is not recorded as delivered when the mail host is only blanks", async () => {
    // Before, "configured" read the raw variable and the transport the trimmed
    // one: the digest ran, reached nobody, and was recorded complete.
    await fleetWithAWeek();
    vi.stubEnv("SMTP_HOST", "   ");

    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({
      recipients: 0,
      details: { reason: "not-configured" },
    });
    expect(mailbox.sent).toEqual([]);
    expect(await db.notificationDelivery.count()).toBe(0);
  });

  it("succeeds without sending when nobody has a mailbox", async () => {
    await createUser({ role: "MANAGER", username: "curie" });
    await expect(sendWeeklyDigest(WEEK_OF)).resolves.toMatchObject({
      recipients: 0,
      details: { reason: "no-recipients" },
    });
  });

  it("says the books hold no entry yet, rather than dating one, before the first is recorded", async () => {
    await createUser({ role: "MANAGER", email: "manager@test.local" });
    await sendWeeklyDigest(WEEK_OF);

    const dashboard = await createTranslator(READER, "dashboard");
    const text = mailbox.to("manager@test.local")[0]!.text;
    expect(text).toContain(dashboard("noEntryYet"));
    expect(text).not.toContain(stem((date) => dashboard("lastEntryAt", { date })));
  });

  it("leaves the link out when the deployment names no address at all", async () => {
    await fleetWithAWeek();
    vi.stubEnv("APP_URL", "   ");
    await sendWeeklyDigest(WEEK_OF);

    const t = await createTranslator(READER, "notifications");
    const text = mailbox.to("manager@test.local")[0]!.text;
    expect(text).not.toContain(stem((url) => t("weeklyDigestLink", { url })));
    expect(text).toContain(t("weeklyDigestOptOut"));
  });

  it("reports the week before the fleet's current one when called without a day, as the scheduler calls it", async () => {
    await fleetWithAWeek();
    const lastWeek = addDays(startOfWeek(await currentBusinessDay()), -7);

    await expect(sendWeeklyDigest()).resolves.toMatchObject({
      recipients: 2,
      details: { week: lastWeek, delivery: "complete" },
    });
    const t = await createTranslator(READER, "notifications");
    const range = new Intl.DateTimeFormat(READER, DATE_TIME_FORMATS.dayLong).formatRange(
      businessDayToDate(lastWeek),
      businessDayToDate(addDays(lastWeek, 6)),
    );
    expect(mailbox.to("manager@test.local")[0]!.subject).toBe(t("weeklyDigestSubject", { range }));
  });
});
