import { prisma, type Prisma } from "@mtm/database";

type Db = Prisma.TransactionClient | typeof prisma;

export interface MfaFactorFlag {
  readonly passkey: boolean;
  readonly totp: boolean;
}

/**
 * Whether these accounts hold a passkey or a verified TOTP.
 *
 * The secret never leaves the database. The function answers only for the
 * stamped holder, a manager of a fleet they sit in, or a platform operator —
 * anyone else gets no row, which reads here as "no factor".
 */
export async function mfaFactorFlags(
  userIds: readonly string[],
  db: Db = prisma,
): Promise<Map<string, MfaFactorFlag>> {
  const flags = new Map<string, MfaFactorFlag>();
  if (userIds.length === 0) return flags;
  const rows = await db.$queryRaw<{ userId: string; hasPasskey: boolean; hasTotp: boolean }[]>`
    SELECT "userId", "hasPasskey", "hasTotp"
      FROM mfa_factor_flags(${[...userIds]}::uuid[])
  `;
  for (const row of rows) {
    flags.set(row.userId, { passkey: row.hasPasskey, totp: row.hasTotp });
  }
  return flags;
}
