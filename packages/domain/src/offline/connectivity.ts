/**
 * Whether this device can reach the application, as far as anyone knows.
 *
 * The React store and navigator listeners live in `apps/web`. This package
 * only names the shape so `savedNoticeKey` and callers share one type.
 */

export type ConnectionState = "online" | "offline";

export interface Connectivity {
  readonly connection: ConnectionState;
  /** False after the last request that got no answer from the application. */
  readonly reachable: boolean;
}
