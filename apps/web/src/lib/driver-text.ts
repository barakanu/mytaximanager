import type { BusinessDay, ShortfallReason } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import type { DriverStatement, TakingsReceipt } from "@mtm/services";

/**
 * What a manager sends a driver, as a message: the day's receipt, or the
 * account over a week or a month.
 *
 * The argument about a short day is settled on the telephone, in WhatsApp,
 * where the manager used to type the figures from memory. These write them
 * from the books instead, one line a day, so what the driver reads is what the
 * screen holds and nothing else. Pure: every word and format comes in through
 * the wording, so the page and a test build the same text.
 */

export interface DriverTextWording {
  /** Scoped to `driver`. */
  readonly t: (key: NamespaceKey<"driver">, values?: Record<string, string | number>) => string;
  readonly money: (minorUnits: number) => string;
  /** "lun. 12 oct.", for a line of the statement. */
  readonly day: (day: BusinessDay) => string;
  /** "lundi 12 octobre", inside a sentence. */
  readonly date: (day: BusinessDay) => string;
  readonly reason: (reason: ShortfallReason) => string;
}

/** What is still owed, as one line, or the line that says nothing is. */
function owedLine(owes: { readonly outstanding: number } | null, w: DriverTextWording): string {
  return owes
    ? w.t("statementTextOwes", { amount: w.money(owes.outstanding) })
    : w.t("statementTextNothingOwed");
}

/** The account over the statement's period: a line a day, the total, what is owed. */
export function driverStatementText(statement: DriverStatement, w: DriverTextWording): string {
  const lines = [
    w.t("statementTextTitle", { fleet: statement.fleetName, name: statement.driver.name }),
    w.t("statementTextPeriod", { from: w.day(statement.from), to: w.day(statement.to) }),
    "",
  ];
  if (statement.days.length === 0) lines.push(w.t("statementTextNoDays"));
  for (const day of statement.days) {
    const values = {
      day: w.day(day.day),
      number: day.motorcycleNumber,
      amount: w.money(day.amount),
    };
    lines.push(
      day.reason
        ? w.t("statementTextDayReason", { ...values, reason: w.reason(day.reason) })
        : w.t("statementTextDay", values),
    );
  }
  lines.push(
    "",
    w.t("statementTextTotal", {
      paid: w.money(statement.paid),
      expected: w.money(statement.expected),
    }),
    owedLine(statement.owes, w),
  );
  return lines.join("\n");
}

/** One day's takings, as the driver who handed them over keeps them. */
export function takingsReceiptText(receipt: TakingsReceipt, w: DriverTextWording): string {
  return [
    w.t("receiptTextTitle", { fleet: receipt.fleetName }),
    w.t("receiptText", {
      name: receipt.driverName,
      amount: w.money(receipt.amount),
      number: receipt.motorcycleNumber,
      date: w.date(receipt.day),
    }),
    owedLine(receipt.owes, w),
  ].join("\n");
}
