/**
 * Debts, as far as pure rules reach them: who a debt is with, and whether it is
 * late.
 *
 * A supplier balance names its supplier in its own column. A driver advance
 * names nobody in writing: it points at the driver, so the driver's name lives
 * in one place and anonymising the driver removes it from every advance too.
 */

import { dayCount } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import type { RuleBreach } from "./errors";

export interface DebtParty {
  readonly counterparty: string | null;
  readonly driver?: { readonly name: string } | null;
}

/** Who a debt is with, or null for an advance whose driver has been anonymised. */
export function debtPartyName(debt: DebtParty): string | null {
  if (debt.counterparty?.trim()) return debt.counterparty;
  const name = debt.driver?.name.trim();
  return name ? name : null;
}

/**
 * What a due date breaks: a debt does not fall due before the day it was
 * contracted. Due that very day is a bill to pay on delivery.
 *
 * Every form bounds the field, but a form is not the only writer: an
 * operation queued on a device, or sent straight to a route, would open a
 * debt that is late the day it is born and raises that evening's reminder.
 * The schemas and the writer of a debt's details apply this one rule.
 */
export function dueDateBreaches(debt: {
  readonly contractedOn: BusinessDay;
  readonly dueOn?: BusinessDay | null | undefined;
}): RuleBreach[] {
  if (!debt.dueOn || debt.dueOn >= debt.contractedOn) return [];
  return [
    {
      field: "dueOn",
      messageKey: "debt.dueBeforeContracted",
      message: "A debt does not fall due before the day it was contracted",
      params: { field: "dueOn" },
    },
  ];
}

/** What deciding whether a debt is overdue needs to know about it. */
export interface DebtDue {
  readonly isVoided: boolean;
  readonly isSettled: boolean;
  /** An advance the fleet has stopped expecting back. Absent reads as no. */
  readonly isWrittenOff?: boolean;
  /** The day it falls due, or `null` for an open-ended debt. */
  readonly dueOn: BusinessDay | null;
}

/** Whether anything is still expected on a debt: not voided, settled or written off. */
function isOwed(debt: DebtDue): boolean {
  return !debt.isVoided && !debt.isSettled && debt.isWrittenOff !== true;
}

/**
 * Whether a debt is past its due date on a given day.
 *
 * Due on the day itself is not yet late. A voided debt never existed, a
 * settled one is owed by nobody and a written-off one is expected from
 * nobody, so none of them is ever overdue; a debt with no due date is
 * open-ended and never shows as late.
 */
export function isOverdue(debt: DebtDue, asOf: BusinessDay): boolean {
  return isOwed(debt) && debt.dueOn !== null && debt.dueOn < asOf;
}

/**
 * Where one debt stands against the fleet's calendar.
 *
 * `dueInDays` is the whole days from the day read to the due date
 * (`dayCount`), so a debt due tomorrow reads as one day and one due today as
 * none; it is `null` when there is nothing to count down to — no due date,
 * already late, settled, written off, or voided.
 */
export interface DebtStanding {
  readonly overdue: boolean;
  readonly dueInDays: number | null;
}

/**
 * The one reading of a debt's standing on a day: the debts list, a debt's own
 * page and the dashboard all take it from here, so none of them can call a
 * debt late that another calls on time.
 */
export function debtStanding(debt: DebtDue, day: BusinessDay): DebtStanding {
  const overdue = isOverdue(debt, day);
  const counting = debt.dueOn !== null && !overdue && isOwed(debt);
  return {
    overdue,
    dueInDays: counting && debt.dueOn !== null ? dayCount(day, debt.dueOn) : null,
  };
}

/**
 * Whether a standing asks the reader to act: late, or due within `soonDays`
 * (`FleetSettings.debtSoonDays`, a week unless a manager says otherwise).
 */
export function isDueSoon(standing: DebtStanding, soonDays: number): boolean {
  return standing.overdue || (standing.dueInDays !== null && standing.dueInDays <= soonDays);
}

/**
 * What is owed, in the order it has to be paid: late first, then the largest
 * balance. A list opened to find out what to pay next reads it top down.
 */
export function rankByUrgency<
  T extends { readonly standing: DebtStanding; readonly outstanding: number },
>(debts: readonly T[]): T[] {
  return debts.toSorted((a, b) => {
    const byLateness = Number(b.standing.overdue) - Number(a.standing.overdue);
    return byLateness !== 0 ? byLateness : b.outstanding - a.outstanding;
  });
}
