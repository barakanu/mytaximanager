"use client";

import { useState } from "react";
import {
  type Account,
  type BusinessDay,
  ExpenseCategory,
  type StandDownReason,
  paysForStandDown,
} from "@mtm/domain";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import {
  type BelowZero,
  type DayBalances,
  belowZero,
  chosenStandDown,
  paidFrom,
} from "./paid-from";

/** An immobilisation a repair cost may name, as the page hands it to the form. */
export interface PayableChoice {
  readonly id: string;
  readonly motorcycleId: string;
  readonly reason: StandDownReason;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

/** What a form opens on, when it was opened from somewhere that knows. */
export interface ExpenseOpening {
  /** The day the page was opened on (a day's card, a motorcycle's page). */
  readonly day?: BusinessDay;
  readonly category?: ExpenseCategory;
  readonly motorcycleId?: string;
  readonly standDownId?: string;
}

/**
 * What an expense form decides from its category and motorcycle, once for the
 * full form and the day's quick expense:
 *
 * - the account follows the category until the manager picks one — a repair,
 *   its parts or a service from the maintenance fund (`paidFrom`);
 * - a payment that would take that account below zero is said before the
 *   save (`belowZero`);
 * - a repair cost of a motorcycle is offered the immobilisations it may pay
 *   for, its running or latest one chosen until the manager picks another or
 *   none — proposed, never sent in silence: the field shows what goes.
 */
export function useExpensePayment({
  balances,
  payable,
  opening = {},
}: {
  /** What the two accounts hold on the day recorded, for the warning. */
  balances: DayBalances | null;
  /** The immobilisations still open to a repair bill, the latest first. */
  payable: readonly PayableChoice[];
  opening?: ExpenseOpening;
}) {
  const { currency } = useFleetTerms();
  const [category, setCategory] = useState<ExpenseCategory>(
    opening.category ?? ExpenseCategory.FUEL,
  );
  // The account the manager picked; until they do, the category's.
  const [picked, setPicked] = useState<Account | null>(null);
  const [motorcycleId, setMotorcycleId] = useState(opening.motorcycleId ?? "");
  // The immobilisation the manager picked ("" for none); until they do, the first offered.
  const [standDownPick, setStandDownPick] = useState<string | null>(opening.standDownId ?? null);
  const [onCredit, setOnCredit] = useState(false);
  const [dueOn, setDueOn] = useState("");
  const account = paidFrom(category, picked);
  const offered =
    motorcycleId !== "" && paysForStandDown(category)
      ? payable.filter((standDown) => standDown.motorcycleId === motorcycleId)
      : [];
  const standDownId = chosenStandDown(offered, standDownPick);

  return {
    category,
    setCategory: (next: ExpenseCategory) => {
      setCategory(next);
      if (next === ExpenseCategory.ACQUISITION) {
        setOnCredit(false);
        setDueOn("");
      }
    },
    account,
    pickAccount: setPicked,
    motorcycleId,
    setMotorcycleId,
    /** The immobilisations this entry may name: none unless it is a repair cost of a motorcycle. */
    offered,
    standDownId,
    pickStandDown: setStandDownPick,
    onCredit,
    setOnCredit,
    dueOn,
    setDueOn,
    /** Whether paying `amountText` from the account takes it below zero. */
    warning: (amountText: string): BelowZero | null =>
      onCredit ? null : belowZero(amountText, account, balances, currency),
    /** Back to the category's account and no motorcycle, for the next entry. */
    clear: () => {
      setPicked(null);
      setMotorcycleId("");
      setStandDownPick(null);
      setOnCredit(false);
      setDueOn("");
    },
  };
}

/** Everything the payment fields draw, and the moves they make. */
export type ExpensePayment = ReturnType<typeof useExpensePayment>;
