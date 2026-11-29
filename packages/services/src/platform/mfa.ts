/**
 * Every account owes a second factor (passkey or TOTP).
 *
 * `requireMfa` stays true after migration and is no longer a switch.
 * Enrollment and last-factor rules follow `accountRequiresSecondFactor`.
 * Coverage tells an operator who has not enrolled yet, and the list names
 * those accounts so support can open them.
 */

import { asOperator } from "./operators";

interface AccountWithoutMfaRow {
  id: string;
  name: string;
  username: string | null;
  email: string | null;
  fleets: string[] | null;
}

/** How many accounts can sign in, and how many of them hold no second factor. */
export async function mfaCoverage(
  operatorId: string,
): Promise<{ readonly accounts: number; readonly without: number }> {
  const [row] = await asOperator(
    operatorId,
    (tx) =>
      tx.$queryRaw<{ accounts: number; without: number }[]>`
        SELECT * FROM platform_mfa_coverage()`,
  );
  return { accounts: row?.accounts ?? 0, without: row?.without ?? 0 };
}

export interface AccountWithoutMfa {
  readonly id: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
  /** Active fleets this account still sits in, name order. */
  readonly fleets: readonly string[];
}

/**
 * Active accounts that can sign in and hold neither a passkey nor a verified
 * TOTP — the ones coverage counts as `without`, named for the console.
 */
export async function platformAccountsWithoutMfa(operatorId: string): Promise<AccountWithoutMfa[]> {
  // A relation filter would see no second-factor row: those tables are the
  // holder's, and this transaction is stamped as the operator. The definer
  // lists who is missing a factor and returns no secret.
  const rows = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<AccountWithoutMfaRow[]>`SELECT * FROM platform_accounts_without_mfa()`,
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email,
    fleets: row.fleets ?? [],
  }));
}

/** The platform requires a second factor of every account. */
export async function mfaRequired(): Promise<boolean> {
  return true;
}
