import type { ConnectionState } from "@mtm/domain/offline/connectivity";
import type { FlushBlock } from "@mtm/domain/offline/outcome";

/** What the sync badge knows when it draws itself. */
export interface BadgeView {
  readonly connection: ConnectionState;
  /** False after the last request that got no answer from the application. */
  readonly reachable: boolean;
  readonly blocked: FlushBlock | null;
  /** This account's items on the device, refused ones included. */
  readonly pending: number;
  /** Items refused, or that nobody can be shown to own. */
  readonly refused: number;
  readonly isFlushing: boolean;
  readonly justSettled: boolean;
}

/** The one thing the badge says, and what it says it with. */
export type BadgeState =
  | { readonly kind: "offline"; readonly pending: number }
  | { readonly kind: "blocked"; readonly blocked: FlushBlock; readonly pending: number }
  | { readonly kind: "unreachable"; readonly pending: number }
  | { readonly kind: "refused"; readonly count: number }
  | { readonly kind: "syncing"; readonly pending: number }
  | { readonly kind: "pending"; readonly pending: number }
  | { readonly kind: "synced" }
  | { readonly kind: "online" };

/**
 * What the badge says, in order of what the manager most needs to know.
 *
 * - With no network, that first — with the count, since what is waiting
 *   matters most exactly when nothing can leave.
 * - A server that will take nothing from this session, and why: "pending"
 *   would suggest that waiting helps.
 * - A network that leads nowhere (a portal, a dead resolver): "pending" would
 *   be true and misleading.
 * - A refusal, above anything merely waiting: it needs a decision.
 * - A drain under way, then what waits, then a brief "sent" once everything
 *   has left.
 * - Otherwise nothing is drawn — silence only when nothing is pending.
 */
export function badgeStateOf(view: BadgeView): BadgeState {
  const { pending } = view;
  if (view.connection === "offline") return { kind: "offline", pending };
  if (view.blocked && pending > 0) return { kind: "blocked", blocked: view.blocked, pending };
  if (!view.reachable && pending > 0) return { kind: "unreachable", pending };
  if (view.refused > 0) return { kind: "refused", count: view.refused };
  if (view.isFlushing && pending > 0) return { kind: "syncing", pending };
  if (pending > 0) return { kind: "pending", pending };
  if (view.justSettled) return { kind: "synced" };
  return { kind: "online" };
}
