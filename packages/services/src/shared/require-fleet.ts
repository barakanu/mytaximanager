import { currentFleetId } from "@mtm/database";

/**
 * The active fleet, or a hard failure. Prefer this over falling back to the
 * legacy seed fleet: a missing context must not silently read another tenant.
 */
export function requireCurrentFleetId(): string {
  const id = currentFleetId();
  if (!id) {
    throw new Error("No active fleet in this async context");
  }
  return id;
}
