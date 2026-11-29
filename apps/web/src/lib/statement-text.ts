import {
  type BusinessDay,
  type ExpectationKind,
  endOfMonth,
  endOfWeek,
  type ShortfallReason,
} from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import type { MonthStatement, WeekStatement } from "@mtm/services";

/**
 * The figures as a message.
 *
 * The partners talk on WhatsApp, and the manager's Friday report is a text
 * typed by hand — "Moto 2 : 4 jours, 24 000, lundi pluie". These build that
 * text from the books, one line per motorcycle and one per figure, so what is
 * pasted into the conversation is what the screen shows and nothing else.
 *
 * Pure: every word and every format comes in through `TextWording`, so the
 * same builder serves the page (next-intl) and a test (the catalogue read
 * directly), and neither the language nor the currency is decided here.
 */

type TextTranslator = (
  key: NamespaceKey<"statementText">,
  values?: Record<string, string | number>,
) => string;

export interface TextWording {
  /** Scoped to `statementText`. */
  readonly t: TextTranslator;
  readonly money: (minorUnits: number) => string;
  readonly percent: (value: number) => string;
  /** "lun." */
  readonly weekday: (day: BusinessDay) => string;
  /** "25 septembre 2026" */
  readonly date: (day: BusinessDay) => string;
  /** "21–25 septembre 2026" */
  readonly range: (from: BusinessDay, to: BusinessDay) => string;
  /** "septembre 2026" */
  readonly month: (day: BusinessDay) => string;
  readonly reason: (reason: ShortfallReason) => string;
  /** A driver's name, or the word for one who has been anonymised. */
  readonly rider: (name: string) => string;
}

function line(w: TextWording, label: string, value: string): string {
  return w.t("line", { label, value });
}

function motorcycleLabel(
  w: TextWording,
  number: number,
  rider: { readonly name: string } | null,
): string {
  return rider
    ? w.t("motorcycleWithRider", { number, rider: w.rider(rider.name) })
    : w.t("motorcycle", { number });
}

function takingsValue(w: TextWording, actual: number, target: number, rate: number | null): string {
  return rate === null
    ? w.money(actual)
    : w.t("withTarget", {
        amount: w.money(actual),
        target: w.money(target),
        rate: w.percent(rate),
      });
}

/**
 * The week, motorcycle by motorcycle.
 *
 * Every day that is not a plain full day is named in brackets after the
 * motorcycle's figure: the day it fell short and why, and — kept apart from
 * those, in its own words — the day nobody has entered. A partner reading
 * "4 j" needs to know whether the fifth day was rain or a gap in the record.
 */
export function weekStatementText(week: WeekStatement, w: TextWording): string {
  const first = week.days[0] ?? week.from;
  const last = week.days[week.days.length - 1] ?? week.to;
  const lines = [w.t("weekTitle", { range: w.range(first, last) })];

  for (const row of week.rows) {
    const notes: string[] = [];
    for (const cell of row.days) {
      if (cell.state === "MISSING") {
        notes.push(w.t("dayNote", { day: w.weekday(cell.day), note: w.t("notRecorded") }));
      } else if (cell.state === "STOOD_DOWN") {
        notes.push(w.t("dayNote", { day: w.weekday(cell.day), note: w.t("stoodDown") }));
      } else if (cell.state === "NO_DRIVER") {
        notes.push(w.t("dayNote", { day: w.weekday(cell.day), note: w.reason("NO_DRIVER") }));
      } else if (cell.reason !== null && (cell.state === "NONE" || cell.state === "RECORDED")) {
        notes.push(w.t("dayNote", { day: w.weekday(cell.day), note: w.reason(cell.reason) }));
      }
    }
    const days = w.t("days", { count: row.daysWorked });
    const amount = row.total === 0 && row.rider === null ? w.t("noRider") : w.money(row.total);
    const value = w.t("daysAndAmount", { days, amount });
    const suffix = notes.length > 0 ? ` ${w.t("notes", { notes: notes.join(", ") })}` : "";
    lines.push(`${line(w, motorcycleLabel(w, row.motorcycle.number, row.rider), value)}${suffix}`);
  }

  lines.push(
    line(w, w.t("takings"), takingsValue(w, week.actual, week.adjustedTarget, week.adjustedRate)),
  );
  lines.push(line(w, w.t("expenses"), w.money(week.expenses)));
  if (week.writtenOff > 0) lines.push(line(w, w.t("writtenOff"), w.money(week.writtenOff)));
  lines.push(line(w, w.t("result"), w.money(week.net)));
  lines.push(line(w, w.t("maintenance"), w.money(week.maintenanceSetAside)));
  const wholeWeek = week.to === endOfWeek(week.from);
  lines.push(
    line(
      w,
      w.t(wholeWeek ? "cashWeekEnd" : "cashToday"),
      w.t("cashDetail", {
        total: w.money(week.cash.total),
        cash: w.money(week.cash.cash),
        fund: w.money(week.cash.maintenanceFund),
      }),
    ),
  );
  const weekUnrecorded = motorcycleDaysToRecord(week.daysToRecord);
  if (weekUnrecorded > 0) {
    lines.push(line(w, w.t("unrecorded"), String(weekUnrecorded)));
  }
  return lines.join("\n");
}

/** The month on one page, as a message. */
export function monthStatementText(month: MonthStatement, w: TextWording): string {
  const lines = [w.t("monthTitle", { month: w.month(month.month) })];

  for (const row of month.perMotorcycle) {
    const days = w.t("daysOf", { worked: row.daysWorked, operable: row.operableDays });
    const amount =
      row.adjustedRate === null
        ? w.money(row.actual)
        : `${w.money(row.actual)} ${w.t("notes", { notes: w.percent(row.adjustedRate) })}`;
    lines.push(
      line(
        w,
        w.t("motorcycle", { number: row.motorcycle.number }),
        w.t("daysAndAmount", { days, amount }),
      ),
    );
  }

  const { takings } = month;
  lines.push(
    line(
      w,
      w.t("takings"),
      takingsValue(w, takings.actual, takings.adjustedTarget, takings.adjustedRate),
    ),
  );
  lines.push(line(w, w.t("expenses"), w.money(month.expenses.total)));
  if (month.writtenOff > 0) lines.push(line(w, w.t("writtenOff"), w.money(month.writtenOff)));
  lines.push(line(w, w.t("result"), w.money(month.result)));
  lines.push(line(w, w.t("maintenance"), w.money(month.maintenanceSetAside)));

  const closing = month.cash.closing;
  const wholeMonth = month.to.slice(0, 7) !== month.month.slice(0, 7) || month.to === endOf(month);
  lines.push(
    line(
      w,
      w.t(wholeMonth ? "cashClosing" : "cashToday"),
      w.t("cashDetail", {
        total: w.money(closing.total),
        cash: w.money(closing.cash),
        fund: w.money(closing.maintenanceFund),
      }),
    ),
  );
  if (month.capital.contributions > 0) {
    lines.push(line(w, w.t("contributions"), w.money(month.capital.contributions)));
  }
  if (month.capital.payouts > 0) {
    lines.push(line(w, w.t("payouts"), w.money(month.capital.payouts)));
  }
  if (month.debts.supplier > 0) {
    lines.push(line(w, w.t("supplierDebts"), w.money(month.debts.supplier)));
  }
  if (month.debts.advances > 0) {
    lines.push(line(w, w.t("advances"), w.money(month.debts.advances)));
  }
  const monthUnrecorded = motorcycleDaysToRecord(month.daysToRecord);
  if (monthUnrecorded > 0) {
    lines.push(line(w, w.t("unrecorded"), String(monthUnrecorded)));
  }
  return lines.join("\n");
}

/** How many motorcycle-days the days still to record lack, all told. */
function motorcycleDaysToRecord(days: readonly { readonly missing: number }[]): number {
  return days.reduce((sum, entry) => sum + entry.missing, 0);
}

/** The last day of the statement's month. */
function endOf(month: MonthStatement): BusinessDay {
  return endOfMonth(month.month);
}

/** One motorcycle's day, as the day screen has it. */
export interface DayLine {
  readonly number: number;
  readonly rider: { readonly name: string } | null;
  readonly dailyTarget: number;
  /** What the day owes of it (`expectationOf`): only a due day counts towards the target. */
  readonly owed: ExpectationKind;
  readonly revenue: {
    readonly amount: number;
    readonly reason: ShortfallReason | null;
  } | null;
}

/**
 * What else the evening message carries besides the takings: the day's
 * expenses, the drawer, and what is still owed — the same figures a partner
 * used to type after pasting a screenshot.
 */
export interface DayStatementSummary {
  readonly expenses: number;
  readonly cash: {
    readonly cash: number;
    readonly maintenanceFund: number;
    readonly total: number;
  };
  readonly debts: { readonly supplier: number; readonly advances: number };
}

/**
 * The day, motorcycle by motorcycle, against what the day was expected to
 * bring in. A motorcycle nobody has entered says so, in the same words the
 * week uses; one the day asked nothing of says why — off the road, the
 * driver's day, a rest day — and adds nothing to the target. When `summary`
 * is handed in, expenses, cash and open debts follow the total — the same
 * closing lines the week and the month already carry.
 */
export function dayStatementText(
  day: {
    readonly day: BusinessDay;
    readonly rows: readonly DayLine[];
    readonly summary?: DayStatementSummary;
  },
  w: TextWording,
): string {
  const lines = [w.t("dayTitle", { date: w.date(day.day) })];
  let total = 0;
  let target = 0;
  for (const row of day.rows) {
    if (row.owed === "DUE") target += row.dailyTarget;
    let value: string;
    if (row.revenue === null) {
      value = unrecordedWord(w, row.owed);
    } else if (row.revenue.amount > 0) {
      total += row.revenue.amount;
      value = row.revenue.reason
        ? `${w.money(row.revenue.amount)} ${w.t("notes", { notes: w.reason(row.revenue.reason) })}`
        : w.money(row.revenue.amount);
    } else {
      value = row.revenue.reason ? w.reason(row.revenue.reason) : w.money(0);
    }
    lines.push(line(w, motorcycleLabel(w, row.number, row.rider), value));
  }
  lines.push(
    line(w, w.t("total"), w.t("totalOf", { amount: w.money(total), target: w.money(target) })),
  );
  const { summary } = day;
  if (summary) {
    lines.push(line(w, w.t("expenses"), w.money(summary.expenses)));
    lines.push(
      line(
        w,
        w.t("cashToday"),
        w.t("cashDetail", {
          total: w.money(summary.cash.total),
          cash: w.money(summary.cash.cash),
          fund: w.money(summary.cash.maintenanceFund),
        }),
      ),
    );
    if (summary.debts.supplier > 0) {
      lines.push(line(w, w.t("supplierDebts"), w.money(summary.debts.supplier)));
    }
    if (summary.debts.advances > 0) {
      lines.push(line(w, w.t("advances"), w.money(summary.debts.advances)));
    }
  }
  return lines.join("\n");
}

/** What a day with nothing entered says, by what the day owed. */
function unrecordedWord(w: TextWording, owed: ExpectationKind): string {
  switch (owed) {
    case "STOOD_DOWN":
      return w.t("stoodDown");
    case "DRIVER":
      return w.t("driverDay");
    case "REST":
    case "OUT_OF_SERVICE":
      return w.t("restDay");
    case "NO_DRIVER":
      return w.reason("NO_DRIVER");
    case "DUE":
      return w.t("notRecorded");
  }
}
