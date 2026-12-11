"use client";

import { useState } from "react";
import {
  Account,
  type AmountReading,
  type CurrencyTerms,
  isMemberOf,
  readMajorInput,
  suggestedRetention,
  toMajorString,
} from "@mtm/domain";
import type { DayRow } from "@/features/today/day-row";

/**
 * The part of the slip that collects an advance out of the money handed over.
 *
 * Held beside the slip's other fields (`useEntryForm`), for the same reason:
 * they must survive the settled row taking the form's place while an entry is
 * in flight. Folded until the manager opens it; opened, it proposes the excess
 * over the day's target, capped at what the advance still owes
 * (`suggestedRetention`), and follows the figure typed above until a figure of
 * its own is typed here. Several advances are offered oldest first, the order
 * they are collected in, the oldest chosen. The repayment lands in the cash
 * box unless the manager sends it to the maintenance fund.
 */
export function useRetention(row: DayRow, currency: CurrencyTerms) {
  const [open, setOpen] = useState(false);
  const [debtId, setDebtId] = useState("");
  const [account, setAccount] = useState<Account>(Account.CASH);
  /** What was typed in the retention's own field; null while it follows the proposal. */
  const [typed, setTyped] = useState<string | null>(null);

  const advance =
    row.advances.find((candidate) => candidate.debtId === debtId) ?? row.advances[0] ?? null;

  /** The retention's field as shown, against the total read above. */
  const textFor = (total: AmountReading | null): string => {
    if (typed !== null) return typed;
    const proposed =
      advance && total?.ok
        ? suggestedRetention(total.minorUnits, row.dailyTarget, advance.outstanding)
        : 0;
    return proposed > 0 ? toMajorString(proposed, currency) : "";
  };

  return {
    /** The driver's open advances, oldest first; none, and the slip offers no retention. */
    advances: row.advances,
    /** What the driver owes across them, as the folded section quotes it. */
    owed: row.advances.reduce((sum, candidate) => sum + candidate.outstanding, 0),
    advance,
    open: open && advance !== null,
    setOpen: (value: boolean) => {
      setOpen(value);
      if (!value) setTyped(null);
    },
    choose: setDebtId,
    account,
    setAccount: (value: string) => {
      if (isMemberOf(Account, value)) setAccount(value);
    },
    type: setTyped,
    textFor,
    /** The retention as the domain judges it, or null when none is carved out. */
    draftFor: (total: AmountReading | null) =>
      open && advance
        ? {
            debtId: advance.debtId,
            amount: readMajorInput(textFor(total), currency),
            outstanding: advance.outstanding,
            account,
          }
        : null,
    reset: () => {
      setOpen(false);
      setDebtId("");
      setAccount(Account.CASH);
      setTyped(null);
    },
  };
}
