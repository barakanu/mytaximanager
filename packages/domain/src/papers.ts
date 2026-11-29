import { dayCount } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";

/**
 * The papers a motorcycle rides under, and whether they still cover it.
 *
 * A paper is a dated document: an insurance certificate, a registration, a
 * roadworthiness inspection, a road tax receipt. What the fleet needs to know
 * about each is one thing — is it still good today — and that answer is a
 * comparison of two business days, which is why it lives here rather than on
 * a screen. Three motorcycles of a real fleet were ridden without insurance
 * while the certificate sat, undated, among the motorcycle's photographs.
 */

export const PaperKind = {
  INSURANCE: "INSURANCE",
  /** The registration certificate ("carte grise"). */
  REGISTRATION: "REGISTRATION",
  /** The periodic roadworthiness inspection. */
  INSPECTION: "INSPECTION",
  /** Road tax, vignette, trade licence. */
  ROAD_TAX: "ROAD_TAX",
  /** Anything else with a term: named by its label. */
  OTHER: "OTHER",
} as const;
export type PaperKind = (typeof PaperKind)[keyof typeof PaperKind];

/**
 * Every kind, in the order the screens offer them. Held as text under a CHECK
 * (see `enums.ts`).
 */
export const PAPER_KINDS: readonly PaperKind[] = Object.values(PaperKind);

/**
 * Whether a paper still covers the motorcycle.
 *
 * - VALID: expires more than the warning window away.
 * - EXPIRING: expires within the window — today included, since a paper that
 *   runs out tonight is one to renew this morning.
 * - EXPIRED: ran out before today.
 * - UNKNOWN: no expiry recorded — or no paper at all, for a kind every
 *   motorcycle must carry (`FleetSettings.expectedPaperKinds`, insurance
 *   unless a manager says otherwise: the state that let three motorcycles go
 *   uninsured unnoticed). Treated as a problem to look into, not as good news.
 */
export type PaperStatus = "VALID" | "EXPIRING" | "EXPIRED" | "UNKNOWN";

/**
 * Days ahead within which a paper is reported as expiring, until a manager
 * says otherwise: the window is a setting (`FleetSettings.paperWarningDays`),
 * and a caller that holds the settings passes it.
 */
export const DEFAULT_PAPER_WARNING_DAYS = 30;

export function paperStatus(
  expiresOn: BusinessDay | null,
  today: BusinessDay,
  warnDays: number = DEFAULT_PAPER_WARNING_DAYS,
): PaperStatus {
  if (expiresOn === null) return "UNKNOWN";
  const left = dayCount(today, expiresOn);
  if (left < 0) return "EXPIRED";
  if (left <= warnDays) return "EXPIRING";
  return "VALID";
}

/**
 * How urgently a status asks for attention, for sorting a list of alerts:
 * an expired paper before one about to expire, and an unknown one — which may
 * be either — between the two.
 */
export const PAPER_STATUS_SEVERITY: Readonly<Record<PaperStatus, number>> = {
  EXPIRED: 0,
  UNKNOWN: 1,
  EXPIRING: 2,
  VALID: 3,
};

interface DatedPaper {
  readonly kind: string;
  readonly expiresOn: BusinessDay | null;
}

/**
 * The paper that speaks for each kind: the one expiring last.
 *
 * A renewal is a new row and the paper it replaces stays, so a motorcycle
 * insured for three years holds three insurance rows. Only the latest term
 * says whether it is covered. A dated paper outranks an undated one of the
 * same kind: an old certificate whose term was never typed in must not hide
 * the current one, nor the current one be hidden by it.
 *
 * The kind is the paper's own: a motorcycle's insurance or a driver's
 * licence. Callers that pass a typed kind keep it on the map.
 */
export function currentPapers<T extends DatedPaper>(papers: readonly T[]): Map<string, T> {
  const current = new Map<string, T>();
  for (const paper of papers) {
    const held = current.get(paper.kind);
    if (!held || outlasts(paper, held)) current.set(paper.kind, paper);
  }
  return current;
}

function outlasts(candidate: DatedPaper, held: DatedPaper): boolean {
  if (candidate.expiresOn === null) return false;
  if (held.expiresOn === null) return true;
  return candidate.expiresOn > held.expiresOn;
}

/** One kind's standing, from the paper that speaks for it — or from none. */
export interface PaperCoverage<K extends string = string> {
  readonly kind: K;
  readonly status: PaperStatus;
  readonly expiresOn: BusinessDay | null;
  /** The paper the status was read from; null for an expected kind with none. */
  readonly paperId: string | null;
  readonly label: string | null;
}

/**
 * The standing of each kind held — and of each kind that is expected,
 * whether or not it is. In the order `kinds` lists them.
 */
export function paperCoverage<K extends string>(
  papers: readonly {
    readonly id: string;
    readonly kind: K;
    readonly expiresOn: BusinessDay | null;
    readonly label: string | null;
  }[],
  kinds: readonly K[],
  expected: readonly K[],
  today: BusinessDay,
  warnDays: number,
): PaperCoverage<K>[] {
  const current = currentPapers(papers);
  const states: PaperCoverage<K>[] = [];
  for (const kind of kinds) {
    const paper = current.get(kind);
    if (paper) {
      states.push({
        kind,
        status: paperStatus(paper.expiresOn, today, warnDays),
        expiresOn: paper.expiresOn,
        paperId: paper.id,
        label: paper.label,
      });
    } else if (expected.includes(kind)) {
      states.push({ kind, status: "UNKNOWN", expiresOn: null, paperId: null, label: null });
    }
  }
  return states;
}
