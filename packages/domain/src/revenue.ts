/**
 * Rules governing how a day's takings are recorded and split.
 *
 * The arrangement agreed with drivers:
 *   — the driver hands over a fixed amount on each working day;
 *   — the other days of the week are the driver's own;
 *   — on a full day, part of the takings is set aside for maintenance and the
 *     rest feeds the cash box.
 *
 * The split is computed once, at entry time, and frozen on the row. If a
 * motorcycle's parameters change later, history still reads exactly as it was
 * observed.
 */

import { RevenueType, ShortfallReason } from "./enums";
import { type RuleBreach, refuseFirst } from "./errors";
import { assertAmount } from "./money/amount";

interface MotorcycleTerms {
  /** Takings expected from a full working day. */
  readonly dailyTarget: number;
  /** Amount set aside for maintenance, taken only on a full day. */
  readonly maintenanceShare: number;
}

interface RevenueEntry {
  readonly amount: number;
  readonly type: RevenueType;
  readonly reason?: ShortfallReason | null | undefined;
  readonly note?: string | null | undefined;
}

interface RevenueSplit {
  readonly cashShare: number;
  readonly maintenanceShare: number;
}

/**
 * Splits takings between the cash box and the maintenance fund.
 *
 * The fund is only fed on a full day. On a half or partial day everything goes
 * to cash: in practice a short day is instead *topped up* from the fund to
 * reach a round figure, so feeding it at the same moment would be incoherent.
 * Those top-ups exist as explicit transfers between accounts, never as an
 * implicit split.
 */
export function splitRevenue(entry: RevenueEntry, terms: MotorcycleTerms): RevenueSplit {
  assertAmount(entry.amount, "Revenue");

  if (entry.amount === 0) {
    return { cashShare: 0, maintenanceShare: 0 };
  }

  if (entry.type !== RevenueType.FULL_DAY) {
    return { cashShare: entry.amount, maintenanceShare: 0 };
  }

  // A full day short of the maintenance share cannot fund it entirely; only
  // what was actually collected is set aside.
  const maintenanceShare = Math.min(terms.maintenanceShare, entry.amount);
  return { cashShare: entry.amount - maintenanceShare, maintenanceShare };
}

/**
 * Type suggested from the amount alone, used to pre-fill the entry screen.
 *
 * The manager always has the final say: only he knows whether a short day was
 * an agreed half day or a disappointing full one.
 */
export function suggestRevenueType(amount: number, dailyTarget: number): RevenueType {
  assertAmount(amount, "Revenue");
  if (amount === 0) return RevenueType.NONE;
  if (amount >= dailyTarget) return RevenueType.FULL_DAY;
  // A half day is traditionally settled at exactly half the target.
  if (amount * 2 === dailyTarget) return RevenueType.HALF_DAY;
  return RevenueType.PARTIAL;
}

/** Reasons that reflect a decision taken, rather than a setback endured. */
const PLANNED_STAND_DOWN_REASONS: ReadonlySet<ShortfallReason> = new Set([
  ShortfallReason.MAINTENANCE,
  ShortfallReason.PUBLIC_HOLIDAY,
  ShortfallReason.GRANTED_DAY,
]);

/**
 * Planned stand-downs are excluded from the adjusted target.
 *
 * Without this distinction a deliberate maintenance day — that is, a good
 * decision — would read as underperformance, and the achievement rate would
 * become meaningless: a well-maintained fleet would be indistinguishable from
 * a badly run one.
 */
export function isPlannedStandDown(reason: ShortfallReason | null | undefined): boolean {
  return reason != null && PLANNED_STAND_DOWN_REASONS.has(reason);
}

/**
 * Every coherence rule a day's takings break, in the order they are refused.
 *
 * The one statement of these rules: the entry form and the device's queue file
 * each breach beside its field, the writer refuses on the first. Written twice
 * — once as schema refinements, once here — they had already drifted, and a
 * form that lets the manager save what the server then refuses leaves the entry
 * in the device's queue, where a refusal arriving on replay has no open form to
 * be handed back to.
 *
 * The shortfall rule needs the motorcycle's target, which a form parsed before
 * the motorcycle is read does not have; without `dailyTarget` it is left to the
 * writer, which always has one.
 */
export function revenueBreaches(entry: RevenueEntry, dailyTarget?: number): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  if (entry.type === RevenueType.NONE) {
    if (entry.amount !== 0) {
      breaches.push({
        field: "amount",
        messageKey: "validation.noneNeedsZero",
        message: "A day recorded as having no revenue must carry a zero amount",
      });
    }
    if (!entry.reason) {
      breaches.push({
        field: "reason",
        messageKey: "validation.noneNeedsReason",
        message: "A day without revenue must state why, otherwise the shortfall cannot be analysed",
      });
    }
  } else if (entry.amount === 0) {
    breaches.push({
      field: "amount",
      messageKey: "validation.zeroNeedsNoneType",
      message: "A zero amount must be recorded as a day without revenue, with its reason",
    });
  } else if (
    dailyTarget !== undefined &&
    needsShortfallReason(entry.amount, dailyTarget) &&
    !entry.reason
  ) {
    breaches.push({
      field: "reason",
      messageKey: "validation.shortfallNeedsReason",
      message: `Revenue is below the ${dailyTarget} target; a reason is required`,
      params: { target: dailyTarget },
    });
  }
  // "Other" is a reason only once it says what it was. Every other reason names
  // a cause a report can group by; "other" on its own names nothing, and three
  // months later nobody can say why that day was short.
  if (entry.reason === ShortfallReason.OTHER && !entry.note?.trim()) {
    breaches.push({
      field: "note",
      messageKey: "validation.otherNeedsNote",
      message: "A shortfall explained as 'other' must say what it was in the note",
    });
  }
  return breaches;
}

/**
 * Checks an entry for coherence before it is written.
 *
 * The same invariants are enforced by CHECK constraints in the database. These
 * checks exist to give the manager a clear message, not to be the sole
 * guardians of data integrity.
 */
function validateRevenue(entry: RevenueEntry, terms: MotorcycleTerms, owesTarget: boolean): void {
  assertAmount(entry.amount, "Revenue");
  refuseFirst(revenueBreaches(entry, owesTarget ? terms.dailyTarget : undefined));
}

/**
 * Whether an amount is far enough above the target to be worth a second look.
 *
 * Takings above the target happen — a good day, a debt settled in cash — but
 * twice the target is where a slipped zero lands, and an entry is only
 * corrected afterwards by voiding it, with a reason, online. The screen asks
 * for a confirmation; nothing refuses the amount. How far above is a setting
 * (`FleetSettings.confirmTakingsFromRate`, a percentage of the target: 200
 * unless a manager says otherwise), compared in whole numbers so a rate and
 * a target never meet as a float.
 */
export function needsAmountConfirmation(
  amount: number,
  dailyTarget: number,
  confirmFromRate: number,
): boolean {
  return dailyTarget > 0 && amount * 100 >= dailyTarget * confirmFromRate;
}

/**
 * Whether a day's takings are short enough to owe an explanation.
 *
 * The screen asks for the reason and `revenueBreaches` refuses the entry
 * without one, so the two must read the target the same way. An agreed half
 * day is settled at exactly half the target (`suggestRevenueType`): it is an
 * arrangement, not a shortfall, and owes no reason.
 */
export function needsShortfallReason(amount: number, dailyTarget: number): boolean {
  return amount < dailyTarget && amount * 2 !== dailyTarget;
}

/**
 * The type a revenue is stored with.
 *
 * The amount decides whether a day was full: the maintenance fund is fed on a
 * full day and on nothing else, so a type that disagrees with the amount moves
 * money into the wrong account. A device replaying a queue after the target
 * changed, or a hand-built request, can send exactly that. Below the target the
 * manager's choice between an agreed half day and a short one stands — only he
 * knows which it was.
 */
function resolveRevenueType(entry: RevenueEntry, terms: MotorcycleTerms): RevenueType {
  if (entry.type === RevenueType.NONE || entry.amount === 0) return entry.type;
  if (entry.amount >= terms.dailyTarget) return RevenueType.FULL_DAY;
  if (entry.type === RevenueType.FULL_DAY)
    return suggestRevenueType(entry.amount, terms.dailyTarget);
  return entry.type;
}

/**
 * Validates, settles the type against the amount, then splits, in one step.
 *
 * `owesTarget` is false on a day the week in force does not make due — the
 * driver's day or a rest day (`expectationOf`): takings then count as
 * collected with no target, so nothing is short and no reason is asked. The
 * type and the split still read the target, as on any day: a full day feeds
 * the maintenance fund.
 */
export function prepareRevenue(
  entry: RevenueEntry,
  terms: MotorcycleTerms,
  owesTarget = true,
): RevenueEntry & RevenueSplit & { readonly target: number } {
  validateRevenue(entry, terms, owesTarget);
  const settled = { ...entry, type: resolveRevenueType(entry, terms) };
  return { ...settled, ...splitRevenue(settled, terms), target: terms.dailyTarget };
}
