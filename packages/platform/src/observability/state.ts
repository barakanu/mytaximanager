/**
 * What `initObservability` armed, read by the reporting functions.
 *
 * Process state, set once: `@mtm/platform/observability/node` arms it, the root reads
 * it. It lives apart from both so the root publishes the reporting functions
 * and nothing else, and so this package's own tests can name a service
 * without booting one.
 */

/** Written into every reported line until a process names itself. */
const UNNAMED = "mtm";

let armed: string | null = null;

/** Records which service this process is. The first call wins. */
export function arm(service: string): void {
  if (armed !== null) return;
  armed = service;
}

export function armedService(): string {
  return armed ?? UNNAMED;
}

/** Forgets what was armed, so the next test starts from a process that never was. */
export function disarmForTests(): void {
  armed = null;
}
