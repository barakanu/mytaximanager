import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Which person the current async work is for — written into `app.user_id` so
 * row-level security on memberships and fleets can show every fleet that
 * person belongs to, not only the active one.
 *
 * Same sharing rules as `fleet-session.ts`: one ALS on `globalThis`, plus an
 * optional request resolver for Next.js Server Components.
 */

type ActorIdResolver = () => string | undefined;

const globalForActor = globalThis as typeof globalThis & {
  __mtmActorAls?: AsyncLocalStorage<string>;
  __mtmActorResolver?: ActorIdResolver;
};

function storage(): AsyncLocalStorage<string> {
  return (globalForActor.__mtmActorAls ??= new AsyncLocalStorage<string>());
}

export function setActorIdResolver(resolver: ActorIdResolver | undefined): void {
  if (resolver) globalForActor.__mtmActorResolver = resolver;
  else delete globalForActor.__mtmActorResolver;
}

/** Runs `work` with `id` as the person for every nested await. */
export function runWithActor<T>(id: string, work: () => T): T {
  return storage().run(id, work);
}

export function enterActor(id: string): void {
  storage().enterWith(id);
}

export function currentActorId(): string | undefined {
  const fromAls = storage().getStore();
  if (fromAls !== undefined) return fromAls;
  const fromResolver = globalForActor.__mtmActorResolver?.();
  if (fromResolver !== undefined) {
    storage().enterWith(fromResolver);
    return fromResolver;
  }
  return undefined;
}
