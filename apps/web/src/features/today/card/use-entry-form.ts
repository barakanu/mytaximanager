"use client";

import { useEffect, useRef, useState } from "react";
import {
  ExpenseCategory,
  type DayEntry,
  type ExpenseCategory as Category,
  type ShortfallReason,
  arrearsGap,
  entryRefusal,
  readMajorInput,
} from "@mtm/domain";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { focusFormRefusal } from "@/lib/offline/use-queued-submit";
import type { DayRow } from "@/features/today/day-row";
import type { Message } from "@/features/today/queued-entries";
import type { CardState } from "@/features/today/use-day-entries";
import { useRetention } from "@/features/today/card/use-retention";

/** Which face the slip shows: the one-tap buttons, the amount form, or the no-takings form. */
export type Mode = "idle" | "amount" | "none";

/** How an entry left the slip: one tap, the amount form, or the no-takings form. */
export type Origin = "tap" | "amount" | "none";

/**
 * The slip's state: what is typed on it, whether it is being sent, and what
 * it still owes before it can be saved.
 *
 * The four fields live here, above the form, rather than inside it. Sending
 * flips the card to `sending`, and the settled row takes the form's place
 * while the request is in flight; a refusal flips it back. A form that owned
 * its own state would come back empty from that round trip, and the manager
 * would be retyping an amount the books never took.
 */
export function useEntryForm({
  row,
  state,
  onRecord,
}: {
  row: DayRow;
  state: CardState;
  onRecord: (entry: DayEntry, origin: Origin) => Promise<boolean>;
}) {
  const { currency, settings } = useFleetTerms();
  const [mode, setMode] = useState<Mode>("idle");
  const [amount, setAmount] = useState<string>("");
  const [reason, setReason] = useState<ShortfallReason | "">("");
  const [note, setNote] = useState("");
  const [owesArrears, setOwesArrears] = useState(false);
  const [costOpen, setCostOpen] = useState(false);
  const [costAmount, setCostAmount] = useState("");
  const [costCategory, setCostCategory] = useState<Category>(ExpenseCategory.FUEL);
  const [costDescription, setCostDescription] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const retention = useRetention(row, currency);
  /** After a save tap: surface empty required fields the same way as other forms. */
  const [checked, setChecked] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const refusalRef = useRef<HTMLParagraphElement>(null);

  const refusal = state.kind === "open" ? state.refusal : null;

  // Keyed on what the refusal says, not on the object: a refusal read back off
  // the queue is rebuilt every time the live query re-runs — another card
  // saved, a sync attempt — and focus must not jump here each time.
  const refusalToken = refusal ? `${refusal.key}|${JSON.stringify(refusal.params ?? null)}` : null;
  useEffect(() => {
    if (refusalToken === null) return;
    focusFormRefusal(formRef.current, refusalRef.current);
  }, [refusalToken]);

  const close = () => {
    setMode("idle");
    setAmount("");
    setReason("");
    setNote("");
    setOwesArrears(false);
    setCostOpen(false);
    setCostAmount("");
    setCostCategory(ExpenseCategory.FUEL);
    setCostDescription("");
    setConfirming(false);
    setChecked(false);
    retention.reset();
  };

  /**
   * Hands the entry over. What was typed is cleared only once it has been
   * kept: a refusal leaves the amount, the reason and the note where they were.
   */
  const run = async (entry: DayEntry, origin: Origin) => {
    setBusy(true);
    try {
      if (await onRecord(entry, origin)) close();
    } finally {
      setBusy(false);
    }
  };

  // What the slip still owes before it can be saved, and the entry once it
  // owes nothing: the domain's (`entryRefusal`), against the motorcycle's
  // target and the share of it a manager set for a second look. A retention
  // is carved out of the figure typed in the amount form, never out of a day
  // without takings.
  const total = mode === "none" ? null : readMajorInput(amount, currency);
  // A repayment and a cost paid before the handover are not one slip: each
  // hides the other, and only the open one is judged.
  const costIsOpen = mode === "amount" && costOpen && !retention.open;
  const retained = mode === "amount" && !costOpen ? retention.draftFor(total) : null;
  const costDraft = costIsOpen
    ? {
        category: costCategory,
        amount: readMajorInput(costAmount, currency),
        description: costDescription,
      }
    : null;
  const verdict = entryRefusal(
    {
      amount: total,
      reason: reason === "" ? null : reason,
      note,
      retention: retained,
      takingsCost: costDraft,
      owesArrears: owesArrears && row.driver !== null,
    },
    row.dailyTarget,
    settings.confirmTakingsFromRate,
    // The driver's day and a rest day owe no target: nothing there is short.
    row.owed.kind !== "DRIVER" && row.owed.kind !== "REST",
  );

  /**
   * Why what was typed is not an amount, once there is something to say.
   *
   * Nothing while the box is still empty and Save has not been tapped — every
   * card would otherwise open shouting at a blank field. After a save tap, an
   * empty amount is refused in words like every other form. Zero is not a
   * refusal but a different entry: a day with no takings is the other button,
   * and it asks for a reason.
   */
  const amountRefusal =
    amount.trim() === ""
      ? checked && mode === "amount"
        ? "common.requiredField"
        : null
      : verdict.amount;

  const retentionText = retention.textFor(total);
  /** Why the retention cannot be carved out as typed, on the same terms as the amount's. */
  const retentionRefusal: Message | null =
    retained === null
      ? null
      : retentionText.trim() === ""
        ? checked
          ? { key: "common.requiredField" }
          : null
        : verdict.retention
          ? {
              key: verdict.retention.messageKey,
              ...(verdict.retention.params ? { params: verdict.retention.params } : {}),
            }
          : null;

  const costRefusal: Message | null =
    costDraft === null
      ? null
      : costAmount.trim() === "" || costDescription.trim() === ""
        ? checked
          ? { key: "common.requiredField" }
          : null
        : verdict.takingsCost
          ? {
              key: verdict.takingsCost.messageKey,
              ...(verdict.takingsCost.params ? { params: verdict.takingsCost.params } : {}),
            }
          : null;

  const save = () => {
    setChecked(true);
    if (verdict.entry === null) {
      requestAnimationFrame(() => focusFormRefusal(formRef.current, refusalRef.current));
      return;
    }
    if (mode === "amount" && !confirming && verdict.needsConfirmation) {
      setConfirming(true);
      return;
    }
    void run(verdict.entry, mode === "none" ? "none" : "amount");
  };

  return {
    mode,
    setMode,
    amount,
    /** A new figure asks for its own confirmation, if it needs one. */
    typeAmount: (value: string) => {
      setAmount(value);
      setConfirming(false);
    },
    reason,
    setReason,
    note,
    setNote,
    owesArrears,
    setOwesArrears,
    /**
     * The gap the box can leave owed. Nothing until the slip is a short day
     * with a driver, and nothing while a retention is being carved out.
     */
    arrearsOffer:
      verdict.entry && !verdict.entry.retention && row.driver
        ? arrearsGap({
            target: row.dailyTarget,
            handedOver: verdict.entry.amount,
            type: verdict.entry.type,
            reason: verdict.entry.reason,
            owesTarget: row.owed.kind !== "DRIVER" && row.owed.kind !== "REST",
          })
        : 0,
    confirming,
    busy,
    formRef,
    refusalRef,
    refusal,
    amountRefusal,
    /** The amount form asks why the day fell short; the no-takings form always does. */
    needsReason: mode === "amount" && verdict.asksReason,
    reasonMissing: checked && verdict.reasonMissing,
    noteMissing: checked && verdict.noteMissing,
    /** The figure the confirmation quotes. */
    typedAmount: verdict.entry?.amount ?? 0,
    retention: {
      advances: retention.advances,
      owed: retention.owed,
      /** The advance collected, and what it still owes. */
      advance: retention.advance,
      open: mode === "amount" && retention.open,
      setOpen: (open: boolean) => {
        retention.setOpen(open);
        if (open) setCostOpen(false);
      },
      choose: retention.choose,
      account: retention.account,
      setAccount: retention.setAccount,
      text: retentionText,
      /** A new figure asks for its own confirmation, like the amount's. */
      type: (value: string) => {
        retention.type(value);
        setConfirming(false);
      },
      refusal: retentionRefusal,
      /** The two figures the money handed over is read back as, once both are amounts. */
      split:
        retained?.amount.ok && total?.ok && verdict.retention === null
          ? {
              takings: total.minorUnits - retained.amount.minorUnits,
              retention: retained.amount.minorUnits,
            }
          : null,
    },
    cost: {
      open: costIsOpen,
      setOpen: (open: boolean) => {
        setCostOpen(open);
        if (open) retention.setOpen(false);
        setConfirming(false);
      },
      amount: costAmount,
      type: (value: string) => {
        setCostAmount(value);
        setConfirming(false);
      },
      category: costCategory,
      setCategory: (value: Category) => {
        setCostCategory(value);
        setConfirming(false);
      },
      description: costDescription,
      setDescription: setCostDescription,
      refusal: costRefusal,
      /**
       * The day as the books will count it, once the notes and the cost are
       * both amounts: the notes reached the drawer, the cost had already left.
       */
      readBack:
        costDraft?.amount.ok && total?.ok && verdict.takingsCost === null
          ? {
              earned: total.minorUnits + costDraft.amount.minorUnits,
              cost: costDraft.amount.minorUnits,
            }
          : null,
    },
    close,
    run,
    save,
  };
}

/** Everything the slip's form draws, and the moves it makes. */
export type EntrySlip = ReturnType<typeof useEntryForm>;
