import { enterActor, enterFleet, prisma } from "@mtm/database";
import type { Role } from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { digestOpaqueToken, temporaryPasswordHasExpired } from "@mtm/platform/security";
import { accountMfaFactors, accountNeedsMfaEnrollment } from "./webauthn";

/** Below this, `lastSeenAt` is left alone: rewriting it on every request is waste. */
const TOUCH_THRESHOLD_MS = 60 * 60 * 1000;

export interface SignedInAccount {
  readonly id: string;
  readonly sessionId: string;
  readonly username: string | null;
  /** Absent for an account that signs in with a handle and receives no mail. */
  readonly email: string | null;
  /** When the address was proved. Null when there is no address, or it is unproved. */
  readonly emailVerifiedAt: Date | null;
  readonly name: string;
  readonly role: Role;
  readonly fleetId: string;
  readonly locale: string;
  readonly hasPin: boolean;
  /**
   * The session may reach the change-password screen and nothing else.
   *
   * Set for a temporary password, and for a password of the holder's own that
   * sign-in found too easy to guess. `hasTemporaryPassword` says which, so the
   * screen can say why.
   */
  readonly mustChangePassword: boolean;
  /** The outstanding password was issued, rather than chosen and found guessable. */
  readonly hasTemporaryPassword: boolean;
  /**
   * The session may reach the second-factor enrollment screen and nothing else.
   *
   * Set when this account owes a second factor and holds none (and the
   * test-suite bypass is off).
   */
  readonly mustEnrollMfa: boolean;
  /**
   * When the password or a second factor was last confirmed on this session,
   * for the acts that ask for a step-up (`isRecentlyReauthenticated`).
   */
  readonly reauthenticatedAt: Date | null;
  /** Whether this account already holds a passkey (for step-up UI). */
  readonly hasPasskey: boolean;
  /** Whether this account already holds a verified TOTP (for step-up UI). */
  readonly hasTotp: boolean;
}

/** Resolves a token to its account, or `null` if it is expired or revoked. */
export async function resolveSession(
  token: string,
  now: Date = new Date(),
): Promise<SignedInAccount | null> {
  // SECURITY DEFINER: no actor is stamped yet; sessions RLS would hide the row.
  const [byToken] = await prisma.$queryRaw<
    {
      id: string;
      userId: string;
      expiresAt: Date;
      fleetId: string | null;
      lastSeenAt: Date;
      reauthenticatedAt: Date | null;
    }[]
  >`SELECT id, "userId", "expiresAt", "fleetId", "lastSeenAt", "reauthenticatedAt"
      FROM session_by_token_hash(${digestOpaqueToken(token)})`;

  if (!byToken) return null;

  if (byToken.expiresAt.getTime() <= now.getTime()) {
    // Opportunistic cleanup: an expired session encountered is removed. It is
    // already refused whatever happens to the row, and the nightly purge takes
    // one this misses, so a failure is said and not thrown.
    await prisma.$executeRaw`SELECT purge_expired_sessions(${now}::timestamptz)`.catch(
      (error: unknown) => {
        log("warn", "session.expired.unremoved", { error: errorName(error) });
      },
    );
    return null;
  }

  // Memberships and the account need the person (or fleet) GUC.
  enterActor(byToken.userId);
  if (byToken.fleetId) enterFleet(byToken.fleetId);

  const session = await prisma.session.findUnique({
    where: { id: byToken.id },
    select: {
      id: true,
      expiresAt: true,
      fleetId: true,
      lastSeenAt: true,
      reauthenticatedAt: true,
      user: {
        select: {
          id: true,
          username: true,
          email: true,
          emailVerifiedAt: true,
          name: true,
          locale: true,
          isActive: true,
          pinHash: true,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: true,
        },
      },
    },
  });

  if (!session) return null;
  if (!session.user.isActive) return null;

  const memberships = await prisma.membership.findMany({
    where: { userId: session.user.id, isActive: true },
    select: { fleetId: true, role: true },
    orderBy: { createdAt: "asc" },
  });
  // A session names its fleet. A withdrawn seat does not borrow another
  // fleet's role and keep working there.
  const membership = session.fleetId
    ? memberships.find((row) => row.fleetId === session.fleetId)
    : memberships[0];
  if (!membership) return null;

  // A session opened with a temporary password that has since expired is good
  // for nothing: the change-password screen would refuse the password anyway,
  // and sign-in says why.
  if (
    session.user.mustChangePassword &&
    temporaryPasswordHasExpired(session.user.temporaryPasswordExpiresAt, now.getTime())
  ) {
    return null;
  }

  const mustEnrollMfa =
    !session.user.mustChangePassword && (await accountNeedsMfaEnrollment(session.user.id));
  const factors = await accountMfaFactors(session.user.id);

  if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_THRESHOLD_MS) {
    // Bookkeeping for the list of sessions, never a reason to refuse this one.
    await prisma.session
      .updateMany({ where: { id: session.id }, data: { lastSeenAt: now } })
      .catch((error: unknown) => {
        log("warn", "session.touch.failed", { error: errorName(error) });
      });
  }

  const fleetId = session.fleetId ?? membership.fleetId;
  enterFleet(fleetId);

  return {
    id: session.user.id,
    sessionId: session.id,
    username: session.user.username,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
    name: session.user.name,
    fleetId,
    role: membership.role,
    locale: session.user.locale,
    hasPin: session.user.pinHash !== null,
    mustChangePassword: session.user.mustChangePassword,
    hasTemporaryPassword: session.user.temporaryPasswordExpiresAt !== null,
    mustEnrollMfa,
    reauthenticatedAt: session.reauthenticatedAt,
    hasPasskey: factors.passkey,
    hasTotp: factors.totp,
  };
}
