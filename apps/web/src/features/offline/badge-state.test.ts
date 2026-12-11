import { describe, expect, it } from "vitest";
import { type BadgeView, badgeStateOf } from "./badge-state";

/**
 * What the sync badge says. It is the manager's one way of seeing that nothing
 * he typed is lost, so which state wins when several hold at once is the
 * guarantee: a refusal is never hidden behind "pending", a stuck queue never
 * reads as a quiet one.
 */

const quiet: BadgeView = {
  connection: "online",
  reachable: true,
  blocked: null,
  pending: 0,
  refused: 0,
  isFlushing: false,
  justSettled: false,
};

describe("badgeStateOf", () => {
  it("draws nothing, and says online, only when nothing is waiting", () => {
    expect(badgeStateOf(quiet)).toEqual({ kind: "online" });
    expect(badgeStateOf({ ...quiet, pending: 1 })).toEqual({ kind: "pending", pending: 1 });
  });

  it("says offline first, with the count, whatever else holds", () => {
    const everything = {
      ...quiet,
      connection: "offline" as const,
      reachable: false,
      blocked: "NON_AUTHENTICATED" as const,
      pending: 3,
      refused: 1,
      isFlushing: true,
    };
    expect(badgeStateOf(everything)).toEqual({ kind: "offline", pending: 3 });
    expect(badgeStateOf({ ...quiet, connection: "offline" })).toEqual({
      kind: "offline",
      pending: 0,
    });
  });

  it("says why nothing can be sent before that anything is waiting", () => {
    const blocked = { ...quiet, blocked: "OTHER_ACCOUNT" as const, pending: 2, refused: 1 };
    expect(badgeStateOf(blocked)).toEqual({
      kind: "blocked",
      blocked: "OTHER_ACCOUNT",
      pending: 2,
    });
    // A blocked session with nothing waiting is nothing to report.
    expect(badgeStateOf({ ...quiet, blocked: "OTHER_ACCOUNT" })).toEqual({ kind: "online" });
  });

  it("calls a network that leads nowhere unreachable, not pending", () => {
    expect(badgeStateOf({ ...quiet, reachable: false, pending: 2, isFlushing: true })).toEqual({
      kind: "unreachable",
      pending: 2,
    });
    expect(badgeStateOf({ ...quiet, reachable: false })).toEqual({ kind: "online" });
  });

  it("puts a refusal above anything merely waiting or being sent", () => {
    expect(badgeStateOf({ ...quiet, refused: 2, pending: 3, isFlushing: true })).toEqual({
      kind: "refused",
      count: 2,
    });
    // Also one nobody can be shown to own, which counts for no account.
    expect(badgeStateOf({ ...quiet, refused: 1 })).toEqual({ kind: "refused", count: 1 });
  });

  it("shows a drain under way, then a brief 'sent' once everything has left", () => {
    expect(badgeStateOf({ ...quiet, pending: 1, isFlushing: true })).toEqual({
      kind: "syncing",
      pending: 1,
    });
    expect(badgeStateOf({ ...quiet, isFlushing: true })).toEqual({ kind: "online" });
    expect(badgeStateOf({ ...quiet, justSettled: true })).toEqual({ kind: "synced" });
    expect(badgeStateOf({ ...quiet, justSettled: true, pending: 1 })).toEqual({
      kind: "pending",
      pending: 1,
    });
  });
});
