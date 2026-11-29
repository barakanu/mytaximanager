/**
 * The papers a driver rides under, and whether they still cover them.
 *
 * A licence used to be a box on the roster. Three motorcycles were ridden
 * without insurance because the certificate was a photograph with no expiry;
 * a driver whose permit had run out was the same hole, with a yes instead of
 * a photograph. The papers are dated rows, judged by the same `paperStatus`
 * a motorcycle's insurance is.
 */

export const DriverPaperKind = {
  /** The driving licence. */
  LICENCE: "LICENCE",
  /** The medical certificate a professional rider must renew. */
  MEDICAL: "MEDICAL",
  /** The professional permit, where the fleet's country issues one. */
  PROFESSIONAL: "PROFESSIONAL",
  /** Anything else with a term: named by its label. */
  OTHER: "OTHER",
} as const;
export type DriverPaperKind = (typeof DriverPaperKind)[keyof typeof DriverPaperKind];

/** Every kind, in the order the screens offer them. Held as text under a CHECK. */
export const DRIVER_PAPER_KINDS: readonly DriverPaperKind[] = Object.values(DriverPaperKind);

/** The papers a manager may require of every driver, each once, in that order. */
export function expectedDriverPaperKindsOf(kinds: readonly string[]): DriverPaperKind[] {
  return DRIVER_PAPER_KINDS.filter((kind) => kinds.includes(kind));
}

/**
 * Whether a licence is on file: any current LICENCE row, dated or not.
 *
 * Validity is `paperStatus`. This is only "the roster used to tick a box".
 */
export function licenceOnFile(papers: readonly { readonly kind: string }[]): boolean {
  return papers.some((paper) => paper.kind === DriverPaperKind.LICENCE);
}
