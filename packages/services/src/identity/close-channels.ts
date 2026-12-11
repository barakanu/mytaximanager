import type { Prisma } from "@mtm/database";

/**
 * Closes every live channel an account still holds: sessions, trusted devices
 * and push endpoints. Used when access is withdrawn, credentials rotate, or
 * personal data is erased — one place so those acts cannot leave a cookie or
 * a nudge open.
 */
export async function closeAccountChannels(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<{ sessions: number; devices: number; subscriptions: number }> {
  const [{ count: sessions }, { count: devices }, { count: subscriptions }] = await Promise.all([
    tx.session.deleteMany({ where: { userId } }),
    tx.trustedDevice.deleteMany({ where: { userId } }),
    tx.pushSubscription.deleteMany({ where: { userId } }),
  ]);
  return { sessions, devices, subscriptions };
}
