import { describe, expect, it, vi } from "vitest";

// Next.js's server sets this before loading anything; its request store reads it.
vi.hoisted(() => {
  const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
  (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage;
});

import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { currentActorId, currentFleetId } from "@mtm/services/fleet-binding";
import { bindRequestActor, bindRequestFleet } from "./active-fleet";

/**
 * Which fleet a request's queries run for, wherever in the request they are
 * made.
 *
 * The session is read inside a helper the page or action awaits, and the
 * components beside the page never read it at all. The binding is kept
 * against the request store Next.js holds for each request, so every chain of
 * that request — and no chain of another — finds it.
 */

type Store = Parameters<typeof workUnitAsyncStorage.run>[0];

/** A request: its own store, as Next.js gives each one. */
function asRequest<T>(work: () => Promise<T>): Promise<T> {
  return workUnitAsyncStorage.run({ type: "request" } as unknown as Store, work);
}

/** What `readSignedInSession` does: read, then bind, inside a helper. */
async function readsTheSession(fleetId: string | null, actorId: string | null): Promise<void> {
  await Promise.resolve();
  bindRequestFleet(fleetId);
  bindRequestActor(actorId);
}

/** A component beside the page: a chain of its own, that never read the session. */
function besideThePage(pauseMs: number) {
  return new Promise<{ fleet: string | undefined; actor: string | undefined }>((resolve) => {
    setTimeout(() => resolve({ fleet: currentFleetId(), actor: currentActorId() }), pauseMs);
  });
}

describe("the request's fleet", () => {
  it("reaches the caller of the helper that read the session", async () => {
    const seen = await asRequest(async () => {
      await readsTheSession("fleet-a", "person-a");
      return { fleet: currentFleetId(), actor: currentActorId() };
    });
    expect(seen).toEqual({ fleet: "fleet-a", actor: "person-a" });
  });

  it("reaches a component that never read the session", async () => {
    const seen = await asRequest(async () => {
      const component = besideThePage(5);
      await readsTheSession("fleet-a", "person-a");
      return component;
    });
    expect(seen).toEqual({ fleet: "fleet-a", actor: "person-a" });
  });

  it("stays each request's own when two run at once", async () => {
    const request = (fleetId: string, actorId: string, pauseMs: number) =>
      asRequest(async () => {
        const component = besideThePage(pauseMs);
        await readsTheSession(fleetId, actorId);
        return component;
      });
    const [first, second] = await Promise.all([
      request("fleet-a", "person-a", 10),
      request("fleet-b", "person-b", 1),
    ]);
    expect(first).toEqual({ fleet: "fleet-a", actor: "person-a" });
    expect(second).toEqual({ fleet: "fleet-b", actor: "person-b" });
  });

  it("is no fleet at all for a visitor, nor outside any request", async () => {
    const visitor = await asRequest(async () => {
      await readsTheSession(null, null);
      return besideThePage(1);
    });
    expect(visitor).toEqual({ fleet: undefined, actor: undefined });
    expect(await besideThePage(1)).toEqual({ fleet: undefined, actor: undefined });
  });
});
