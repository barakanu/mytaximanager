import { currentActorId, enterActor } from "@mtm/database";

/**
 * Names this holder on the async chain for the queries that follow.
 *
 * Second-factor tables are visible only to `app.user_id`. Sign-in, enrollment
 * and an assertion learn the person before a session exists, and a later call
 * in the same chain may be about a different account (a test, or the next
 * factor). Stamping replaces whoever was named. A cross-account delete does
 * not use this: it goes through a definer, so a manager's request is not how
 * another person's secret is read.
 */
export function stampHolder(userId: string): void {
  if (currentActorId() !== userId) enterActor(userId);
}
