import { isUniqueViolation, prisma } from "@mtm/database";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";

/**
 * A billing fact the platform already mails, kept where the person can read it.
 *
 * Written beside the mail, never instead of it. A retry of the same fact
 * (`dedupeKey`) is ignored. The row is the person's, not the fleet's.
 */

const ACCOUNT_NOTICE_KINDS = [
  "paymentConfirmed",
  "paymentRejected",
  "trialExtended",
  "trialEnding",
  "trialEnded",
  "trialLapsed",
  "paidEnding",
  "paidEnded",
  "paidLapsed",
] as const;

export type AccountNoticeKind = (typeof ACCOUNT_NOTICE_KINDS)[number];

export interface AccountNoticeDraft {
  readonly userId: string;
  readonly kind: AccountNoticeKind;
  readonly dedupeKey: string;
  readonly href: string;
  readonly days?: number | null;
  readonly fleetName?: string | null;
  readonly amount?: number | null;
  readonly currencyCode?: string | null;
  readonly throughOn?: Date | null;
  readonly note?: string | null;
}

export interface AccountNoticeView {
  readonly id: string;
  readonly kind: AccountNoticeKind;
  readonly days: number | null;
  readonly fleetName: string | null;
  readonly amount: number | null;
  readonly currencyCode: string | null;
  readonly throughOn: Date | null;
  readonly note: string | null;
  readonly href: string;
  readonly readAt: Date | null;
  readonly createdAt: Date;
}

/** Records the fact. A duplicate key, or a failure to write, does not undo the mail. */
export async function recordAccountNotice(draft: AccountNoticeDraft): Promise<void> {
  try {
    await prisma.accountNotice.create({
      data: {
        userId: draft.userId,
        kind: draft.kind,
        dedupeKey: draft.dedupeKey,
        href: draft.href,
        days: draft.days ?? null,
        fleetName: draft.fleetName ?? null,
        amount: draft.amount ?? null,
        currencyCode: draft.currencyCode ?? null,
        throughOn: draft.throughOn ?? null,
        note: draft.note ?? null,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error, "dedupeKey")) return;
    log("error", "accountNotice.unrecorded", { error: errorName(error) });
  }
}

/** Newest first, for this account alone. */
export async function accountNotices(userId: string): Promise<AccountNoticeView[]> {
  const rows = await prisma.accountNotice.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      kind: true,
      days: true,
      fleetName: true,
      amount: true,
      currencyCode: true,
      throughOn: true,
      note: true,
      href: true,
      readAt: true,
      createdAt: true,
    },
  });
  return rows.map((row) => ({ ...row, kind: row.kind as AccountNoticeKind }));
}

export async function unreadAccountNoticeCount(userId: string): Promise<number> {
  return prisma.accountNotice.count({ where: { userId, readAt: null } });
}

/** Marks one of this account's notices read. Another account's id is missing. */
export async function markAccountNoticeRead(
  actor: { readonly id: string },
  noticeId: string,
  now = new Date(),
): Promise<void> {
  const userId = actor.id;
  const { count } = await prisma.accountNotice.updateMany({
    where: { id: noticeId, userId, readAt: null },
    data: { readAt: now },
  });
  if (count === 0) return;
}

export async function markAllAccountNoticesRead(
  actor: { readonly id: string },
  now = new Date(),
): Promise<void> {
  await prisma.accountNotice.updateMany({
    where: { userId: actor.id, readAt: null },
    data: { readAt: now },
  });
}
