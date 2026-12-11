/**
 * The day's slip for one motorcycle: which entry to offer in one tap, and what
 * stands between what was typed and an entry the writer will take.
 *
 * Each rule is already stated elsewhere — what the day owes (`expectationOf`),
 * the coherence rules the writer refuses on (`revenueBreaches`), the figure
 * worth a second look, the type an amount suggests. These are their
 * composition, said once, so the entry screen draws what they decide and a
 * test can read the decisions without rendering a card.
 */

import {
  type Account,
  type ExpenseCategory,
  RevenueType,
  ShortfallReason,
  membersOf,
} from "./enums";
import type { MessageParams } from "./sync";
import type { ExpectationKind } from "./expectation";
import type { AmountReading } from "./money/input";
import { arrearsGap } from "./arrears";
import { type Retention, retentionBreaches } from "./retention";
import { type TakingsCost, takingsCostBreaches } from "./takings-cost";
import {
  needsAmountConfirmation,
  needsShortfallReason,
  revenueBreaches,
  suggestRevenueType,
} from "./revenue";

/** What a day's slip records. */
export interface DayEntry {
  /**
   * The takings stored: the notes in hand, less any retention, plus a cost
   * paid before the handover. That is what the day earned, and what it is
   * judged against.
   */
  readonly amount: number;
  readonly type: RevenueType;
  readonly reason: ShortfallReason | null;
  readonly note: string | null;
  /** What was carved out of the money handed over to pay back an advance, if anything. */
  readonly retention?: Retention | null;
  /**
   * A cost paid out of the takings before the rest was handed over. The notes
   * in hand are `amount` less this, plus any retention.
   */
  readonly takingsCost?: TakingsCost | null;
  /**
   * The gap the driver still owes, when the manager says so. Absent when the
   * shortfall stays the fleet's. The gap is under the takings, the cost included.
   */
  readonly arrears?: number;
}

/**
 * What the bright button offers, before anyone taps.
 *
 * `FULL_DAY`: a day that is due most likely brought the whole target in, and
 * what the bright button records has to be what most likely happened.
 * `ASSIGN_DRIVER`: nobody is on duty, and the rule already counts the day as
 * a loss (`expectationOf`) — there is nothing to type, and the one thing to
 * do is to put somebody on the motorcycle. A motorcycle off the road is not
 * asked at all: its stand-down answers for the day, so no card offers it a
 * button.
 */
export type SuggestedEntry = { readonly kind: "ASSIGN_DRIVER" } | { readonly kind: "FULL_DAY" };

export function suggestedEntryFor(expectation: ExpectationKind): SuggestedEntry {
  return expectation === "NO_DRIVER" ? { kind: "ASSIGN_DRIVER" } : { kind: "FULL_DAY" };
}

/**
 * The shortfall reasons a new entry is offered, with takings or without.
 *
 * A reason that says what a dated period already says is not offered where
 * the period is the answer. Nobody on duty is the
 * rule's to infer, never a reason to type. A day with no takings because the
 * motorcycle was at the garage or in for a service is an immobilisation, and
 * the day's screen offers to declare one; a day it rode and fell short
 * because it broke down on the way still takes the breakdown. Rows recorded
 * with a reason no longer offered keep it: the lists read every value.
 */
const DECLARED_NOT_TYPED: ReadonlySet<ShortfallReason> = new Set([ShortfallReason.NO_DRIVER]);
const DECLARED_WHEN_NOTHING_CAME_IN: ReadonlySet<ShortfallReason> = new Set([
  ShortfallReason.NO_DRIVER,
  ShortfallReason.BREAKDOWN,
  ShortfallReason.MAINTENANCE,
]);

export function offeredShortfallReasons(withTakings: boolean): ShortfallReason[] {
  const withheld = withTakings ? DECLARED_NOT_TYPED : DECLARED_WHEN_NOTHING_CAME_IN;
  return membersOf(ShortfallReason).filter((reason) => !withheld.has(reason));
}

/** A retention on the slip, before it is saved. */
interface RetentionDraft {
  readonly debtId: string;
  /** The figure typed, as read. */
  readonly amount: AmountReading;
  /** What the advance still owes, as the page read it. */
  readonly outstanding: number;
  /** Which account receives the repayment. */
  readonly account: Account;
}

/** What the slip holds before it is saved. */
export interface DayEntryDraft {
  /**
   * The figure typed, as read — everything the driver handed over, a
   * retention included; `null` for a day recorded without takings.
   */
  readonly amount: AmountReading | null;
  readonly reason: ShortfallReason | null;
  readonly note: string;
  /** Part of that figure paying back an advance; absent or null when none is carved out. */
  readonly retention?: RetentionDraft | null;
  /** The driver owes the gap, when the slip's box is ticked. */
  readonly owesArrears?: boolean;
  /**
   * A cost paid before the handover. Absent or null when the section is
   * closed: the notes in hand are then the whole of what the day earned,
   * a retention aside.
   */
  readonly takingsCost?: TakingsCostDraft | null;
}

/** A cost on the slip, before it is saved. */
interface TakingsCostDraft {
  readonly category: ExpenseCategory;
  /** The figure typed, as read. */
  readonly amount: AmountReading;
  readonly description: string;
}

/** What the slip's fields owe before it can be saved, and the entry once they owe nothing. */
export interface EntryRefusal {
  /** Why the figure is not an amount (a message key); null when it is one, or none is asked. */
  readonly amount: string | null;
  /** Whether the slip asks why: a day without takings, or one short of the target. */
  readonly asksReason: boolean;
  /** A reason is asked for and none is chosen. */
  readonly reasonMissing: boolean;
  /** "Other" is chosen and the note does not say what it was. */
  readonly noteMissing: boolean;
  /** The figure is high enough to ask for a second look before it is recorded. */
  readonly needsConfirmation: boolean;
  /** Why the retention cannot be carved out as typed; null when it can, or none is. */
  readonly retention: { readonly messageKey: string; readonly params?: MessageParams } | null;
  /** Why the cost paid before the handover cannot stand; null when it can, or none is. */
  readonly takingsCost: { readonly messageKey: string; readonly params?: MessageParams } | null;
  /** What the slip records once nothing above is owed; null until then. */
  readonly entry: DayEntry | null;
}

/**
 * What stands between a slip and an entry, against the motorcycle's target.
 *
 * The rules are the writer's own (`revenueBreaches`), applied to the entry the
 * slip would send: a zero figure is a day without takings, a day without
 * takings or short of the target says why, and "other" says what it was.
 * Nothing here refuses a high figure; it asks for a confirmation, which is the
 * screen's to collect, from the share of the target the manager set
 * (`confirmFromRate`, `FleetSettings.confirmTakingsFromRate`). A figure that
 * is not an amount stops there: nothing else can be judged until it is one.
 * On a day that owes no target (`owesTarget` false: the driver's day or a
 * rest day of the week in force), takings fall short of nothing and ask no
 * reason, as the writer judges them (`prepareRevenue`).
 *
 * A retention is carved out of the figure typed, and the rest is judged as
 * the day's takings — so a retention that makes the day short asks why, like
 * any short day, and a figure well above the target asks for a second look
 * only when the takings are, not when the excess is the advance coming back.
 * A retention that cannot be carved out (`retentionBreaches`) leaves the
 * takings judged on the whole figure, so the amount's own field says only
 * what is wrong with the amount.
 *
 * A cost paid before the handover is the other way round: it was never in the
 * notes, and the day is judged on the notes plus the cost. A full target met
 * by notes and fuel together asks no reason and owes no gap.
 */
export function entryRefusal(
  draft: DayEntryDraft,
  dailyTarget: number,
  confirmFromRate: number,
  owesTarget = true,
): EntryRefusal {
  const reading = draft.amount;
  if (reading !== null && !reading.ok) {
    return {
      amount: reading.messageKey,
      asksReason: false,
      reasonMissing: false,
      noteMissing: false,
      needsConfirmation: false,
      retention: null,
      takingsCost: null,
      entry: null,
    };
  }

  const total = reading === null ? 0 : reading.minorUnits;
  const carved = retentionVerdict(draft.retention ?? null, reading === null ? 0 : total);
  const retention = carved?.retention ?? null;
  const notesAfterRetention = total - (retention?.amount ?? 0);
  const paid = takingsCostVerdict(draft.takingsCost ?? null, notesAfterRetention);
  const cost = paid?.cost ?? null;
  // What the day earned. The notes are what reached the drawer; the cost had
  // already left them. A retention was never takings.
  const amount = notesAfterRetention + (cost?.amount ?? 0);
  const entry: DayEntry = {
    amount,
    // A figure typed in the amount form is a day with takings, zero included:
    // the rules then send a zero to the day-without-takings form. A cost on
    // top of nothing in hand is takings: the day earned the cost.
    type:
      reading === null
        ? RevenueType.NONE
        : amount <= 0
          ? RevenueType.PARTIAL
          : suggestRevenueType(amount, dailyTarget),
    reason: draft.reason,
    note: draft.note.trim() === "" ? null : draft.note.trim(),
    ...(retention ? { retention } : {}),
    ...(cost ? { takingsCost: cost } : {}),
  };
  const gap = retention
    ? 0
    : arrearsGap({
        target: dailyTarget,
        handedOver: amount,
        type: entry.type,
        reason: entry.reason,
        owesTarget,
      });
  const recorded: DayEntry = draft.owesArrears && gap > 0 ? { ...entry, arrears: gap } : entry;
  // On a day that owes no target (the driver's day, a rest day), takings are
  // collected with nothing to fall short of: the writer asks no reason there.
  const breaches = revenueBreaches(recorded, owesTarget ? dailyTarget : undefined);
  const refusalOn = (field: string) =>
    breaches.find((breach) => breach.field === field)?.messageKey ?? null;
  const amountRefusal = refusalOn("amount");
  const typedAmount = reading !== null && amountRefusal === null;
  const costRefusal = paid?.refusal ?? null;
  return {
    amount: amountRefusal,
    asksReason:
      reading === null || (owesTarget && typedAmount && needsShortfallReason(amount, dailyTarget)),
    reasonMissing: refusalOn("reason") !== null,
    noteMissing: refusalOn("note") !== null,
    needsConfirmation: typedAmount && needsAmountConfirmation(amount, dailyTarget, confirmFromRate),
    retention: carved?.refusal ?? null,
    takingsCost: costRefusal,
    entry: breaches.length === 0 && !carved?.refusal && !costRefusal ? recorded : null,
  };
}

/**
 * A cost judged against the notes it was paid from. The cost once it breaks
 * no rule, or why not. `notesAfterRetention` is what a valid cost is added
 * to, so the takings it must not exceed are that plus the cost itself — which
 * holds whenever the notes are not negative. The check still refuses a cost
 * that would leave them so, which a figure of notes cannot, and a payload can.
 */
function takingsCostVerdict(
  draft: TakingsCostDraft | null,
  notesAfterRetention: number,
): { readonly cost: TakingsCost | null; readonly refusal: EntryRefusal["takingsCost"] } | null {
  if (draft === null) return null;
  if (!draft.amount.ok) return { cost: null, refusal: { messageKey: draft.amount.messageKey } };
  const description = draft.description.trim();
  const amount = draft.amount.minorUnits;
  const [breach] = takingsCostBreaches({
    category: draft.category,
    amount,
    description,
    takings: notesAfterRetention + amount,
  });
  if (breach) {
    return {
      cost: null,
      refusal: {
        messageKey: breach.messageKey,
        ...(breach.params ? { params: breach.params } : {}),
      },
    };
  }
  return { cost: { category: draft.category, amount, description }, refusal: null };
}

/**
 * A retention judged against the figure it is carved out of: the retention
 * once it breaks no rule, or why not. A day without takings (`total` of null
 * reading as zero) is judged as one, so it carries none.
 */
function retentionVerdict(
  draft: RetentionDraft | null,
  total: number,
): {
  readonly retention: Retention | null;
  readonly refusal: EntryRefusal["retention"];
} | null {
  if (draft === null) return null;
  if (!draft.amount.ok)
    return { retention: null, refusal: { messageKey: draft.amount.messageKey } };
  const [breach] = retentionBreaches({
    total,
    type: total === 0 ? RevenueType.NONE : RevenueType.PARTIAL,
    retention: draft.amount.minorUnits,
    outstanding: draft.outstanding,
  });
  if (breach) {
    return {
      retention: null,
      refusal: {
        messageKey: breach.messageKey,
        ...(breach.params ? { params: breach.params } : {}),
      },
    };
  }
  return {
    retention: {
      debtId: draft.debtId,
      amount: draft.amount.minorUnits,
      account: draft.account,
    },
    refusal: null,
  };
}
