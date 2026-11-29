import { isUniqueViolation, prisma } from "@mtm/database";
import { conflict } from "@mtm/domain/errors";
import type { Actor } from "../shared/actor";

/**
 * The devices an account receives nudges on.
 *
 * Registration lives beside the sender rather than beside the account, because
 * the two halves of this table only make sense together: `pushToUser` fans a
 * reminder out to every row it finds for an account, and the reason there is a
 * cap on how many rows that can be is a reason about the sending, not about
 * the account. Withdrawing access is a different act and stays where access is
 * withdrawn — signing out everywhere, deactivating, erasing.
 */

/** How many devices one account receives reminders on. */
export const PUSH_SUBSCRIPTIONS_PER_USER = 10;

/** What a browser hands over when it subscribes. */
interface BrowserSubscription {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

const endpointTaken = () =>
  conflict(
    "settings.pushEndpointTaken",
    "That push endpoint is already registered to another account",
  );

/**
 * Registers the browser the actor is using, for their own account.
 *
 * An endpoint belongs to one browser. Reassigning it across accounts would let
 * anyone who observed a subscription URL steal or silence nudges, so another
 * account's endpoint is refused — checked inside the transaction that writes,
 * and, for two accounts claiming a new endpoint at the same moment, by the
 * unique index, whose refusal is the same sentence rather than a raw failure.
 */
export async function savePushSubscription(
  actor: Actor,
  subscription: BrowserSubscription,
): Promise<void> {
  const input = { ...subscription, userId: actor.id };
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.pushSubscription.findUnique({
        where: { endpoint: input.endpoint },
        select: { userId: true },
      });
      if (existing && existing.userId !== input.userId) throw endpointTaken();

      // Written afresh rather than updated, so `createdAt` says when this device
      // last registered — the column is frozen on update, and the limit below
      // must not drop a phone in daily use for having first registered long ago.
      await tx.pushSubscription.deleteMany({
        where: { endpoint: input.endpoint, userId: input.userId },
      });
      await tx.pushSubscription.create({ data: input });

      // Bounded per account. Every reminder is sent to every row, so a session
      // that registered endpoints in a loop would turn the evening reminder into
      // a flood of requests to push services. The oldest go first — a phone
      // replaced or a browser reinstalled leaves its row behind — and never the
      // device registering now.
      const excess = await tx.pushSubscription.findMany({
        where: { userId: input.userId, endpoint: { not: input.endpoint } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: PUSH_SUBSCRIPTIONS_PER_USER - 1,
        select: { id: true },
      });
      if (excess.length > 0) {
        await tx.pushSubscription.deleteMany({
          where: { id: { in: excess.map((row) => row.id) } },
        });
      }
    });
  } catch (error) {
    if (!isUniqueViolation(error, "endpoint")) throw error;
    // Lost a race for the endpoint. To this account's own browser registering
    // twice at once, that is done; to another account, it is taken.
    const holder = await prisma.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
      select: { userId: true },
    });
    if (holder?.userId !== input.userId) throw endpointTaken();
  }
}

/** Forgets one of one's own browsers; another account's endpoint is left alone. */
export async function removePushSubscription(actor: Actor, endpoint: string): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: actor.id } });
}
