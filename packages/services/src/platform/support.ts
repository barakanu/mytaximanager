import { type Prisma, prisma } from "@mtm/database";
import type { Role } from "@mtm/domain";
import { conflict, notFound } from "@mtm/domain/errors";
import {
  SIGN_IN_ACCOUNT_MAX_ATTEMPTS,
  SIGN_IN_MAX_ATTEMPTS,
  SIGN_IN_WINDOW_MS,
  accountThrottleIdentity,
  generateTemporaryPassword,
  hashSecret,
  hashSignInIdentity,
  sourceKeyPrefix,
} from "@mtm/platform/security";
import { recordAuditEvent, requireChangeReason } from "../audit/events";
import { closeAccountChannels } from "../identity/close-channels";
import { applyTemporaryPassword } from "../identity/accounts/credentials";
import { lockAccount } from "../identity/accounts/lookup";
import { sendPasswordResetLink } from "../identity/password-recovery";
import { clearStoredSignInAttempts } from "../identity/sign-in-limit";
import { purgeTotpCredentials } from "../identity/totp-credentials";
import { purgeWebAuthnCredentials } from "../identity/webauthn-credentials";
import { asOperator } from "./operators";

/**
 * The console's support desk: any account on the platform, whichever fleets
 * it sits in, and the acts that bring a locked-out person back.
 *
 * The accounts are read through a definer function (`platform_accounts`)
 * that refuses any actor who is not an operator. Every act names why it was
 * done, runs as the operator, and lands on the account's trail with no fleet:
 * it is the platform's act, not a fleet's. An operator does not act on their
 * own account here; they change their own password like anybody else.
 */

type Tx = Prisma.TransactionClient;

interface PlatformAccountSeat {
  readonly fleetId: string;
  readonly fleetName: string;
  readonly fleetReference: string;
  readonly role: Role;
  readonly isActive: boolean;
}

/** Failed sign-ins counted in the current window, and whether one is full. */
export interface SignInPressure {
  readonly attempts: number;
  /** When the fullest window empties; null while no window is full. */
  readonly blockedUntil: Date | null;
}

export interface PlatformAccount {
  readonly id: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly name: string;
  readonly isActive: boolean;
  readonly erasedAt: Date | null;
  readonly mustChangePassword: boolean;
  readonly temporaryPasswordExpiresAt: Date | null;
  readonly createdAt: Date;
  readonly isOperator: boolean;
  readonly passkeys: number;
  /** A verified authenticator app is enrolled. */
  readonly hasTotp: boolean;
  readonly openSessions: number;
  readonly lastSeenAt: Date | null;
  readonly lastSignInAt: Date | null;
  readonly memberships: readonly PlatformAccountSeat[];
  /** Owes a second factor under the same rules as enrollment. */
  readonly owesSecondFactor: boolean;
  readonly signIn: SignInPressure;
}

type AccountRow = Omit<PlatformAccount, "signIn" | "owesSecondFactor">;

/**
 * The sign-in windows of these accounts that are still open.
 *
 * An account's guesses are counted from each address (eight) and from
 * anywhere (`SIGN_IN_ACCOUNT_MAX_ATTEMPTS`), keyed on a digest of its throttle
 * identity: the digest is computed here for each account and matched, so the
 * table never has to say whose window a row is.
 */
export async function signInPressureOf(
  userIds: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, SignInPressure>> {
  const since = new Date(now.getTime() - SIGN_IN_WINDOW_MS);
  const windows = await prisma.signInAttempt.findMany({
    where: { firstAttemptAt: { gt: since } },
    select: { identityHash: true, attempts: true, firstAttemptAt: true },
  });
  const pressure = new Map<string, SignInPressure>();
  for (const userId of userIds) {
    const identity = accountThrottleIdentity(userId);
    const anywhere = hashSignInIdentity(identity);
    const perAddress = sourceKeyPrefix(identity);
    let attempts = 0;
    let blockedUntil: Date | null = null;
    for (const window of windows) {
      const ceiling =
        window.identityHash === anywhere
          ? SIGN_IN_ACCOUNT_MAX_ATTEMPTS
          : window.identityHash.startsWith(perAddress)
            ? SIGN_IN_MAX_ATTEMPTS
            : null;
      if (ceiling === null) continue;
      attempts = Math.max(attempts, window.attempts);
      if (window.attempts >= ceiling) {
        const until = new Date(window.firstAttemptAt.getTime() + SIGN_IN_WINDOW_MS);
        if (!blockedUntil || until > blockedUntil) blockedUntil = until;
      }
    }
    pressure.set(userId, { attempts, blockedUntil });
  }
  return pressure;
}

async function withPressure(rows: AccountRow[], now: Date): Promise<PlatformAccount[]> {
  const pressure = await signInPressureOf(
    rows.map((row) => row.id),
    now,
  );
  return rows.map((row) => ({
    ...row,
    owesSecondFactor: true,
    signIn: pressure.get(row.id) ?? { attempts: 0, blockedUntil: null },
  }));
}

/** Accounts whose handle, address or name holds the search; the newest first. Fifty at most. */
export async function platformAccounts(
  operatorId: string,
  search: string,
  now: Date = new Date(),
): Promise<PlatformAccount[]> {
  const rows = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<AccountRow[]>`SELECT * FROM platform_accounts(${search}, NULL::uuid)`,
  );
  return withPressure(rows, now);
}

/** One account, as the support desk sees it. */
export async function platformAccount(
  operatorId: string,
  userId: string,
  now: Date = new Date(),
): Promise<PlatformAccount> {
  const rows = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<AccountRow[]>`SELECT * FROM platform_accounts(NULL, ${userId}::uuid)`,
  );
  const [account] = await withPressure(rows, now);
  if (!account) throw notFound("settings.account");
  return account;
}

/** The account an act is for: not the operator's own, not one erased. */
async function supportedAccount(tx: Tx, operatorId: string, userId: string) {
  if (userId === operatorId) {
    throw conflict("admin.supportOwnAccount", "An operator manages their own account in settings");
  }
  await lockAccount(tx, userId);
  const account = await tx.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      locale: true,
      isActive: true,
      erasedAt: true,
      pinHash: true,
      mustChangePassword: true,
    },
  });
  if (!account) throw notFound("settings.account");
  if (account.erasedAt) throw conflict("admin.supportErased", "This account was erased");
  return account;
}

/**
 * Mails the account the link to choose a new password, good once for an
 * hour. Refused for an account with no address or one that cannot sign in.
 * Answers whether the relay took the mail.
 */
export async function sendAccountResetLink(
  operatorId: string,
  userId: string,
  reason: string,
  now: Date = new Date(),
): Promise<{ readonly sent: boolean; readonly email: string }> {
  const why = requireChangeReason(reason);
  const account = await asOperator(operatorId, async (tx) => {
    const target = await supportedAccount(tx, operatorId, userId);
    if (!target.email) {
      throw conflict("admin.supportNoEmail", "This account has no address to send a link to");
    }
    if (!target.isActive) {
      throw conflict("admin.supportInactive", "This account is deactivated");
    }
    return { ...target, email: target.email };
  });
  const sent = await sendPasswordResetLink(account, now);
  // Recorded once the relay has answered, so the trail says whether it took it.
  await asOperator(operatorId, (tx) =>
    recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "RESET_LINK_SENT",
      entityType: "User",
      entityId: userId,
      reason: why,
      after: { delivered: sent },
    }),
  );
  return { sent, email: account.email };
}

/**
 * A temporary password for an account, shown once to the operator to hand
 * over. Everything established under the old password closes, as when a
 * manager resets one, and the sign-in block lifts so it works at once.
 */
export async function resetAccountPasswordAsOperator(
  operatorId: string,
  userId: string,
  reason: string,
): Promise<{ readonly temporaryPassword: string }> {
  const why = requireChangeReason(reason);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashSecret(temporaryPassword);
  await asOperator(operatorId, async (tx) => {
    const target = await supportedAccount(tx, operatorId, userId);
    await applyTemporaryPassword(tx, target, passwordHash, {
      actorId: operatorId,
      method: "operator",
      reason: why,
      fleetId: null,
    });
  });
  await clearStoredSignInAttempts(accountThrottleIdentity(userId));
  return { temporaryPassword };
}

/** Lifts the sign-in block: every window of the account, from every address. */
export async function unblockAccountSignIn(
  operatorId: string,
  userId: string,
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const why = requireChangeReason(reason);
  const before = (await signInPressureOf([userId], now)).get(userId);
  await asOperator(operatorId, async (tx) => {
    await supportedAccount(tx, operatorId, userId);
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "SIGN_IN_UNBLOCKED",
      entityType: "User",
      entityId: userId,
      reason: why,
      before: { attempts: before?.attempts ?? 0, blocked: before?.blockedUntil != null },
    });
  });
  await clearStoredSignInAttempts(accountThrottleIdentity(userId));
}

/**
 * Signs the account out everywhere: its sessions, trusted devices and push
 * subscriptions. With `factors`, its passkeys and authenticator go too — a
 * lost telephone — and the next sign-in enrolls again when the platform
 * requires a second factor.
 */
export async function closeAccountAccess(
  operatorId: string,
  userId: string,
  reason: string,
  options: { readonly factors: boolean },
): Promise<{ readonly sessions: number; readonly passkeys: number; readonly totp: number }> {
  const why = requireChangeReason(reason);
  return asOperator(operatorId, async (tx) => {
    await supportedAccount(tx, operatorId, userId);
    const closed = await closeAccountChannels(tx, userId);
    const passkeys = options.factors
      ? await purgeWebAuthnCredentials(tx, userId, {
          actorId: operatorId,
          reason: "lost-device",
          note: why,
          fleetId: null,
        })
      : 0;
    const totp = options.factors
      ? await purgeTotpCredentials(tx, userId, {
          actorId: operatorId,
          reason: "lost-device",
          note: why,
          fleetId: null,
        })
      : 0;
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "SESSIONS_CLOSED",
      entityType: "User",
      entityId: userId,
      reason: why,
      after: {
        sessionsClosed: closed.sessions,
        devicesForgotten: closed.devices,
        pushSubscriptionsRemoved: closed.subscriptions,
        passkeysRemoved: passkeys,
        totpRemoved: totp,
        method: "operator",
      },
    });
    return { sessions: closed.sessions, passkeys, totp };
  });
}
