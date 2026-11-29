import { prisma } from "@mtm/database";
import { EMAIL_VERIFY_LIFETIME_DAYS } from "@mtm/domain";
import { conflict } from "@mtm/domain/errors";
import { createOpaqueToken, digestOpaqueToken } from "@mtm/platform/security";
import { appOrigin, sendPlatformMail } from "../notifications/platform-mail";

/**
 * Proving an account can read its address.
 *
 * The books stay open either way: a partner with no address, and a phone that
 * is offline, are not locked out of the ledger. The link is good once, for
 * `EMAIL_VERIFY_LIFETIME_DAYS`, and only its digest is stored. It proves the
 * address it was sent to, so a later change of address cannot be confirmed
 * by the old link.
 */

const LIFETIME_MS = EMAIL_VERIFY_LIFETIME_DAYS * 86_400_000;

export interface EmailHolder {
  readonly id: string;
  readonly email: string;
  readonly locale: string;
  readonly name: string;
}

/**
 * Writes a fresh link for this address and mails it. One link at a time.
 * Whether the relay took the mail is the answer; the row is kept either way
 * so a later resend can replace it.
 */
export async function issueEmailVerification(
  user: EmailHolder,
  now: Date = new Date(),
): Promise<boolean> {
  const token = createOpaqueToken();
  await prisma.$transaction(async (tx) => {
    await tx.emailVerification.deleteMany({ where: { userId: user.id } });
    await tx.emailVerification.create({
      data: {
        userId: user.id,
        email: user.email,
        tokenHash: digestOpaqueToken(token),
        expiresAt: new Date(now.getTime() + LIFETIME_MS),
      },
    });
  });
  return sendPlatformMail("emailVerify", user.email, user.locale, {
    name: user.name,
    link: `${appOrigin()}/verify-email/${token}`,
    days: EMAIL_VERIFY_LIFETIME_DAYS,
  });
}

/** Mails a fresh link after the address on the account changed. */
export async function sendAddressProof(
  userId: string,
  email: string,
  name: string,
): Promise<boolean> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { locale: true },
  });
  return issueEmailVerification({ id: userId, email, locale: user.locale, name });
}

/** Sends a link when this account has an address that is not yet proved. */
export async function sendOwnEmailVerification(
  actor: { readonly id: string },
  now = new Date(),
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: {
      id: true,
      email: true,
      locale: true,
      name: true,
      emailVerifiedAt: true,
      isActive: true,
    },
  });
  if (!user?.isActive || !user.email || user.emailVerifiedAt) return false;
  return issueEmailVerification({ ...user, email: user.email }, now);
}

/** Marks the address proved, or refuses a link that no longer matches it. */
export async function confirmEmailVerification(
  token: string,
  now = new Date(),
): Promise<{ readonly email: string }> {
  const row = await prisma.emailVerification.findUnique({
    where: { tokenHash: digestOpaqueToken(token) },
    select: {
      id: true,
      userId: true,
      email: true,
      expiresAt: true,
      user: { select: { email: true, isActive: true, erasedAt: true } },
    },
  });
  if (
    !row ||
    row.expiresAt.getTime() <= now.getTime() ||
    !row.user.isActive ||
    row.user.erasedAt ||
    row.user.email !== row.email
  ) {
    throw conflict("auth.emailVerifyInvalid", "This link no longer works");
  }

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.emailVerification.deleteMany({ where: { id: row.id } });
    if (count === 0) throw conflict("auth.emailVerifyInvalid", "This link was already used");
    await tx.user.update({
      where: { id: row.userId },
      data: { emailVerifiedAt: now },
    });
    await tx.emailVerification.deleteMany({ where: { userId: row.userId } });
  });
  return { email: row.email };
}

/** Drops links that can no longer prove anything. */
export async function purgeExpiredEmailVerifications(now = new Date()): Promise<number> {
  const { count } = await prisma.emailVerification.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  return count;
}
