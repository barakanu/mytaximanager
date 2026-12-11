import { prisma } from "@mtm/database";
import {
  addDays,
  businessDayToDate,
  changeAgainst,
  formatMoney,
  startOfWeek,
  type AccountBalances,
  type BusinessDay,
  type CurrencyTerms,
} from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import {
  DATE_TIME_FORMATS,
  createTranslator,
  toSupportedLocale,
  type Locale,
} from "@mtm/platform/i18n";
import { log } from "@mtm/platform/observability";
import { accountBalances } from "../ledger/balances";
import { lastEntryReceivedAt, periodFigures, type PeriodFigures } from "../reporting/dashboard";
import { performanceReport, type PerformanceReport } from "../reporting/performance";
import { requireCurrentFleetId } from "../shared/require-fleet";
import { currentBusinessDay, operatingTerms } from "../shared/terms";
import { alreadyReached, emptyTally, rememberDelivery, settle, spokenDay } from "./delivery";
import { isEmailConfigured, sendEmail } from "./email";
import type { JobOutcome } from "./job-outcome";

/**
 * The weekly digest: last week's figures, by email, to everyone who wants them.
 *
 * Email rather than push, because the partners read the figures when they sit
 * down, not when a phone buzzes. One message per person, in their language:
 * the old single message to every address told each partner who all the
 * others were.
 */

interface WeeklyDigestEmail {
  readonly subject: string;
  readonly text: string;
}

interface WeeklyDigestInput {
  readonly from: BusinessDay;
  readonly to: BusinessDay;
  readonly report: PerformanceReport;
  readonly balances: AccountBalances;
  readonly currency: CurrencyTerms;
  /** Takings, expenses and result of the week. */
  readonly figures: PeriodFigures;
  /** The same for the week before, to read the week against. */
  readonly previous: PeriodFigures;
  /** When the latest entry reached the books, or null for none. */
  readonly lastEntryAt: Date | null;
  /** The fleet's time zone, which that moment is told in. */
  readonly timeZone: string;
  /** Where the application answers, for a link to the week; none when unknown. */
  readonly appUrl?: string | null;
}

/**
 * The digest as one reader receives it, in their language.
 *
 * Plain text, laid out to be read in a phone's mail app: the period, a warning
 * first when days are missing (so nobody reads an incomplete week as a bad
 * one), what the week earned — takings, expenses, result, each against the week
 * before — then the target and the cash, one line per motorcycle, how fresh the
 * books are, and a link to the week in the application. Every word and every
 * separator comes from the catalogue; amounts, percentages and dates are
 * formatted for the reader's locale in the fleet's currency.
 */
async function composeWeeklyDigest(
  locale: Locale,
  input: WeeklyDigestInput,
): Promise<WeeklyDigestEmail> {
  const [t, performance, capital, dashboard, motorcycle, units] = await Promise.all([
    createTranslator(locale, "notifications"),
    createTranslator(locale, "performance"),
    createTranslator(locale, "capital"),
    createTranslator(locale, "dashboard"),
    createTranslator(locale, "motorcycle"),
    createTranslator(locale, "units"),
  ]);
  const money = (minorUnits: number, signed = false) =>
    formatMoney(minorUnits, input.currency, locale, { signed });
  const figure = (label: string, value: string) => t("weeklyDigestFigure", { label, value });
  const percent = (value: number, signed = false) =>
    units("percent", {
      value: new Intl.NumberFormat(locale, {
        maximumFractionDigits: 1,
        signDisplay: signed ? "exceptZero" : "auto",
      }).format(value),
    });
  /**
   * A figure beside the same one a week earlier.
   *
   * Which of the two forms the comparison takes — a percentage where there was
   * something to divide by, the difference in money otherwise — is
   * `changeAgainst`'s to decide, because the dashboard shows the same
   * comparison of the same figures and the rule was stated in both places. How
   * the answer is then worded stays this digest's own business.
   */
  const againstLastWeek = (label: string, current: number, before: number, inMoney = false) => {
    const change = changeAgainst(current, before, { crossesZero: inMoney });
    return t("weeklyDigestFigureWithChange", {
      label,
      value: money(current),
      change:
        change.as === "difference" ? money(change.minorUnits, true) : percent(change.percent, true),
    });
  };
  const { overall } = input.report;

  const lines = [
    t("weeklyDigestIntro"),
    t("weeklyDigestPeriod", {
      from: spokenDay(input.from, locale),
      to: spokenDay(input.to, locale, true),
    }),
    "",
  ];

  if (overall.unrecordedDays > 0) {
    lines.push(dashboard("completenessWarning", { count: overall.unrecordedDays }), "");
  }

  lines.push(
    againstLastWeek(performance("actual"), input.figures.revenue, input.previous.revenue),
    againstLastWeek(t("weeklyDigestExpenses"), input.figures.expenses, input.previous.expenses),
    againstLastWeek(t("weeklyDigestResult"), input.figures.result, input.previous.result, true),
    figure(performance("adjustedTarget"), money(overall.adjustedTarget)),
  );
  if (overall.adjustedRate !== null) {
    lines.push(figure(performance("adjustedRate"), percent(overall.adjustedRate)));
  }
  lines.push(figure(capital("cashOnHand"), money(input.balances.total)));

  const rows = [...input.report.perMotorcycle].sort(
    (a, b) => a.motorcycle.number - b.motorcycle.number,
  );
  if (rows.length > 0) {
    lines.push("", performance("perMotorcycle"));
    for (const row of rows) {
      lines.push(
        t("weeklyDigestMotorcycle", {
          motorcycle: motorcycle("label", { number: row.motorcycle.number }),
          actual: money(row.performance.actual),
          target: money(row.performance.adjustedTarget),
          worked: row.performance.daysWorked,
          operable: row.performance.operableDays,
        }),
      );
    }
  }

  lines.push(
    "",
    input.lastEntryAt
      ? dashboard("lastEntryAt", {
          date: new Intl.DateTimeFormat(locale, {
            ...DATE_TIME_FORMATS.instantFullWithTime,
            timeZone: input.timeZone,
          }).format(input.lastEntryAt),
        })
      : dashboard("noEntryYet"),
  );
  if (input.appUrl) {
    // The week's own screen, on that week: its grid, its figures, its report.
    const week = new URL("/week", input.appUrl);
    week.search = new URLSearchParams({ start: input.from }).toString();
    lines.push(t("weeklyDigestLink", { url: week.toString() }));
  }
  lines.push("", t("weeklyDigestOptOut"));

  const range = new Intl.DateTimeFormat(locale, DATE_TIME_FORMATS.dayLong).formatRange(
    businessDayToDate(input.from),
    businessDayToDate(input.to),
  );

  return {
    subject: t("weeklyDigestSubject", { range }),
    text: `${lines.join("\n")}\n`,
  };
}

/** The application's own address, when the deployment names one that parses. */
function applicationUrl(): string | null {
  const value = process.env.APP_URL?.trim();
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Start of the week: send everyone the previous week's figures.
 *
 * `day` is the Monday the digest is due, or any later day of that week for a
 * catch-up: the week reported is always the one before `day`'s week. One email
 * per person — the old single message to every address told each partner who
 * all the others were. An account that turned the digest off in its settings is
 * not written to.
 *
 * Cash on hand is read as it stood at the end of that week, so a digest sent a
 * day late reports the same figure it would have reported on time.
 */
export async function sendWeeklyDigest(day?: BusinessDay): Promise<JobOutcome> {
  const job = "weekly-digest";
  const asOf = day ?? (await currentBusinessDay());
  const from = addDays(startOfWeek(asOf), -7);
  const to = addDays(from, 6);

  if (!isEmailConfigured()) {
    return { job, day: asOf, recipients: 0, details: { reason: "not-configured" } };
  }

  // Anyone without an address is skipped rather than failing the run: signing
  // in needs a handle, not a mailbox. Membership of the active fleet keeps
  // one deployment of many fleets from mailing every tenant the same digest.
  const fleetId = requireCurrentFleetId();
  const people = (
    await prisma.user.findMany({
      where: {
        isActive: true,
        erasedAt: null,
        email: { not: null },
        weeklyDigest: true,
        memberships: { some: { fleetId, isActive: true } },
      },
      select: { id: true, email: true, locale: true },
      orderBy: { createdAt: "asc" },
    })
  ).flatMap((user) => (user.email ? [{ ...user, email: user.email }] : []));
  if (people.length === 0) {
    return { job, day: asOf, recipients: 0, details: { reason: "no-recipients" } };
  }

  const [report, balances, terms, reached, figures, previous, lastEntryAt] = await Promise.all([
    performanceReport(from, to),
    accountBalances(to),
    operatingTerms(),
    alreadyReached(job, from),
    periodFigures(from, to),
    periodFigures(addDays(from, -7), addDays(to, -7)),
    lastEntryReceivedAt(),
  ]);
  const appUrl = applicationUrl();

  const composed = new Map<Locale, WeeklyDigestEmail>();
  const tally = emptyTally();

  for (const person of people) {
    if (reached.has(person.id)) {
      tally.alreadyDelivered += 1;
      continue;
    }
    const locale = toSupportedLocale(person.locale);
    let email = composed.get(locale);
    if (!email) {
      email = await composeWeeklyDigest(locale, {
        from,
        to,
        report,
        balances,
        currency: terms.currency,
        figures,
        previous,
        lastEntryAt,
        timeZone: terms.timeZone,
        appUrl,
      });
      composed.set(locale, email);
    }

    try {
      const sent = await sendEmail({
        to: [person.email],
        subject: email.subject,
        text: email.text,
      });
      if (sent.sent) {
        await rememberDelivery(job, from, person.id, "EMAIL");
        tally.delivered += 1;
      } else {
        tally.unreachable += 1;
      }
    } catch (error) {
      // One refused address must not cost the others their digest.
      tally.failed += 1;
      log("error", `${job}.recipient.failed`, { channel: "EMAIL", error: errorName(error) });
    }
  }

  return settle(job, asOf, tally, { week: from });
}
