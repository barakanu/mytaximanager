import "server-only";

import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { businessDayToDate } from "@mtm/domain";
import { driverName } from "@/lib/names";
import type { DriverTextWording } from "@/lib/driver-text";
import type { TextWording } from "@/lib/statement-text";
import { enumLabel } from "@mtm/platform/i18n";
import { formatDay } from "@/lib/day";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { reportFormatter } from "@/lib/report-format";

/**
 * The words and formats a statement is written with, from the request's
 * locale and the fleet's currency.
 *
 * The builders in `statement-text.ts` are pure; this is the one place they
 * are handed next-intl. The dates are the long forms: a message pasted into a
 * conversation outlives the week it was written in, and "25/09/26" is the
 * kind of date somebody has to think about.
 */
export async function statementWording(): Promise<TextWording> {
  const [text, root, format, locale, { currency }] = await Promise.all([
    getTranslations("statementText"),
    getTranslations(),
    getFormatter(),
    getLocale(),
    loadFleetTerms(),
  ]);
  const report = reportFormatter({ locale, currency, format, t: root });
  return {
    // Every key of the message lives under `statementText`, and the builders
    // name them relative to it.
    t: text,
    money: report.exact,
    percent: report.percent,
    weekday: (day) => formatDay(format, day, "weekdayShort"),
    date: (day) => formatDay(format, day, "dayLong"),
    range: (from, to) =>
      format.dateTimeRange(businessDayToDate(from), businessDayToDate(to), "dayLong"),
    month: (day) => formatDay(format, day, "monthLong"),
    reason: (reason) => enumLabel(root, "shortfallReason", reason),
    rider: (name) => driverName(name, root),
  };
}

/** The words and formats a driver's receipt or statement is written with. */
export async function driverWording(): Promise<DriverTextWording> {
  const [text, root, format, locale, { currency }] = await Promise.all([
    getTranslations("driver"),
    getTranslations(),
    getFormatter(),
    getLocale(),
    loadFleetTerms(),
  ]);
  const report = reportFormatter({ locale, currency, format, t: root });
  return {
    t: text,
    money: report.exact,
    day: (day) => formatDay(format, day, "dayShortWeekday"),
    date: (day) => formatDay(format, day, "dayFullNoYear"),
    reason: (reason) => enumLabel(root, "shortfallReasonShort", reason),
  };
}
