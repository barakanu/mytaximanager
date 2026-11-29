import { asOperator } from "./operators";

/**
 * How far the fleets have got, counted from the books.
 *
 * Opened fleets, those whose required setup is done (terms, a motorcycle in
 * service, a driver), trials still open, fleets that have had a payment
 * confirmed, and the latest write of a taking or an expense. No event table.
 */

export interface PlatformActivation {
  readonly opened: number;
  readonly setupComplete: number;
  readonly trialOpen: number;
  readonly paidOnce: number;
  readonly lastEntryAt: Date | null;
}

export async function platformActivation(operatorId: string): Promise<PlatformActivation> {
  const [row] = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<PlatformActivation[]>`SELECT * FROM platform_activation()`,
  );
  if (!row) {
    return { opened: 0, setupComplete: 0, trialOpen: 0, paidOnce: 0, lastEntryAt: null };
  }
  return row;
}
