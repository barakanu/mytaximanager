import { enterActor, enterFleet, prisma } from "@mtm/database";
import { SESSION_LIFETIME_DAYS, type Role } from "@mtm/domain";
import { conflict, notAuthorised, notFound } from "@mtm/domain/errors";
import { createOpaqueToken, digestOpaqueToken } from "@mtm/platform/security";
import { recordAuditEvent } from "../audit/events";
import { setActor, setFleet } from "../shared/fleet-context";
import { bounded, USER_AGENT_MAX } from "./bounded";
import { type ConnectionKind, describeConnection, recordConnection } from "./connections";

export type { SignedInAccount } from "./session-resolve";
export { resolveSession } from "./session-resolve";

/**
 * The sessions opened against an account, and the devices they are open on.
 *
 * The storage lives here so the application never holds a database handle, not
 * even for signing in. Deciding what to do with a session — reading the cookie,
 * redirecting — stays in the application, because that part is the framework's
 * business and not this one's.
 *
 * The token handed to a browser is opaque and structureless, so it reveals
 * nothing if it leaks, and only its SHA-256 digest is stored: a database that
 * fell into the wrong hands could not be used to sign in, yet lookups stay
 * indexed.
 */

const SESSION_LIFETIME_MS = SESSION_LIFETIME_DAYS * 24 * 3600 * 1000;

export interface OpenedSession {
  /** Given to the browser once and never stored anywhere in this form. */
  readonly token: string;
  readonly expiresAt: Date;
}

export interface OpenSessionOptions {
  readonly userAgent?: string | null;
  /**
   * When set, a `connection_events` row is appended for this opening. Omitted
   * for a password change that only refreshes the cookie after the holder
   * already proved who they are.
   */
  readonly connection?: {
    readonly kind: ConnectionKind;
    readonly ipAddress?: string | null;
  };
  /**
   * Digest that `signInWithPassword` verified. When set, the session opens only
   * if the account still carries that digest — closing the gap between a
   * successful verify and the cookie being set while another request rotates
   * the password.
   */
  readonly expectedPasswordHash?: string;
  /**
   * Digest that `unlockWithPin` verified, held to the same rule: a password
   * change clears the code and closes every session, and an unlock whose
   * comparison it overtook must not open one after it.
   */
  readonly expectedPinHash?: string;
  /** Active fleet for this session; defaults to the account's sole membership. */
  readonly fleetId?: string;
}

/**
 * Opens a session for an account that has just proved who it is.
 *
 * With `expectedPasswordHash` or `expectedPinHash`, the credential that was
 * verified is read again here, held shared inside the transaction that writes
 * the session, and the session opens only if the account still carries it —
 * the one place that race is decided. The connection a sign-in or an unlock
 * names is written in the same transaction, so a refusal leaves no trace of a
 * connection that did not happen.
 */
export async function openSession(
  userId: string,
  options: OpenSessionOptions = {},
  now: Date = new Date(),
): Promise<OpenedSession> {
  const userAgent = bounded(options.userAgent, USER_AGENT_MAX);
  const connection = options.connection
    ? describeConnection({ userId, ...options.connection, userAgent })
    : null;
  const guarded =
    options.expectedPasswordHash !== undefined || options.expectedPinHash !== undefined;

  const token = createOpaqueToken();
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);

  await prisma.$transaction(async (tx) => {
    // Memberships are RLS-scoped to the person or the active fleet; stamp the
    // person before the lookup so a multi-fleet account can open a session.
    await setActor(tx, userId);
    if (guarded) {
      // Checked and written in one transaction, with the account held shared:
      // a password change updates the row and closes the sessions in one
      // transaction of its own, so it either lands before this read and is
      // seen, or waits for this insert and closes the session with the rest.
      const [account] = await tx.$queryRaw<
        { passwordHash: string; pinHash: string | null; isActive: boolean }[]
      >`SELECT "passwordHash", "pinHash", "isActive" FROM users WHERE id = ${userId}::uuid FOR SHARE`;
      refuseRotatedCredentials(account ?? null, options);
    }
    let fleetId = options.fleetId ?? null;
    if (!fleetId) {
      const memberships = await tx.membership.findMany({
        where: { userId, isActive: true },
        select: { fleetId: true },
        take: 2,
      });
      if (memberships.length === 1) fleetId = memberships[0]!.fleetId;
    } else {
      const ok = await tx.membership.findFirst({
        where: { userId, fleetId, isActive: true },
        select: { fleetId: true },
      });
      if (!ok) fleetId = null;
    }
    // The connection is the fleet's the session opens on, and the role it was
    // opened with is the database's to copy from that membership as the row is
    // written: the fleet is stamped first, or neither would be found.
    if (fleetId) await setFleet(tx, fleetId);
    if (connection) await recordConnection(tx, connection);
    await tx.session.create({
      data: {
        tokenHash: digestOpaqueToken(token),
        userId,
        fleetId,
        expiresAt,
        userAgent,
      },
    });
  });

  return { token, expiresAt };
}

/**
 * Refuses a session for a credential the account no longer carries, or for
 * an account whose access was withdrawn while the credential was compared:
 * a deactivation closes the sessions it finds, and one opened just after it
 * must not be the one it missed.
 */
function refuseRotatedCredentials(
  account: { passwordHash: string; pinHash: string | null; isActive: boolean } | null,
  options: OpenSessionOptions,
): void {
  if (account && !account.isActive) {
    throw conflict(
      options.expectedPinHash !== undefined ? "auth.pinIncorrect" : "auth.invalidCredentials",
      "The account was closed during sign-in",
    );
  }
  if (
    options.expectedPasswordHash !== undefined &&
    account?.passwordHash !== options.expectedPasswordHash
  ) {
    // Same catalogue key as a wrong password: distinguishing the race would
    // teach nothing useful and would open a timing channel on concurrent
    // resets.
    throw conflict("auth.invalidCredentials", "The password changed during sign-in");
  }
  if (options.expectedPinHash !== undefined && account?.pinHash !== options.expectedPinHash) {
    throw conflict("auth.pinIncorrect", "The unlock code changed during the unlock");
  }
}

/** One fleet the account may open, for the switcher. */
export type AccountFleet = {
  readonly fleetId: string;
  readonly name: string;
  readonly role: Role;
};

/** Every active membership, oldest first. */
export async function listAccountFleets(userId: string): Promise<AccountFleet[]> {
  enterActor(userId);
  const rows = await prisma.membership.findMany({
    where: { userId, isActive: true },
    select: {
      fleetId: true,
      role: true,
      fleet: { select: { name: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => ({
    fleetId: row.fleetId,
    name: row.fleet.name,
    role: row.role,
  }));
}

/**
 * Points the session at another fleet the account holds a membership of.
 *
 * The next request's actor and RLS GUC follow that fleet. A membership the
 * person does not hold is refused; the cookie itself is unchanged.
 */
export async function switchSessionFleet(token: string, fleetId: string): Promise<AccountFleet> {
  const tokenHash = digestOpaqueToken(token);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true },
  });
  if (!session) throw notAuthorised();

  enterActor(session.userId);
  const membership = await prisma.membership.findFirst({
    where: { userId: session.userId, fleetId, isActive: true },
    select: {
      fleetId: true,
      role: true,
      fleet: { select: { name: true } },
    },
  });
  if (!membership) throw notFound("settings.account");

  await prisma.session.update({
    where: { id: session.id },
    data: { fleetId: membership.fleetId },
  });
  enterFleet(membership.fleetId);
  return {
    fleetId: membership.fleetId,
    name: membership.fleet.name,
    role: membership.role,
  };
}

export async function closeSession(token: string): Promise<void> {
  const tokenHash = digestOpaqueToken(token);
  await prisma.$transaction(async (tx) => {
    const session = await tx.session.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, fleetId: true },
    });
    if (!session) return;
    await setActor(tx, session.userId);
    if (session.fleetId) await setFleet(tx, session.fleetId);
    const memberships = await tx.membership.findMany({
      where: { userId: session.userId, isActive: true },
      select: { fleetId: true, role: true },
      orderBy: { createdAt: "asc" },
    });
    // Counted rather than assumed: a second sign-out sent at once, or "sign out
    // everywhere", may close the row first, and that one wrote the departure.
    const { count } = await tx.session.deleteMany({ where: { id: session.id } });
    if (count === 0) return;
    const membership =
      (session.fleetId ? memberships.find((row) => row.fleetId === session.fleetId) : undefined) ??
      memberships[0];
    await recordAuditEvent(tx, {
      actorId: session.userId,
      actorRole: membership?.role ?? null,
      action: "SIGN_OUT",
      entityType: "User",
      entityId: session.userId,
    });
  });
}

export {
  closeAllSessions,
  listDeviceSessions,
  purgeExpiredSessions,
  revokeDeviceSession,
} from "./session-devices";
