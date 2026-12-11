import "server-only";

import type { BusinessDay } from "@mtm/domain";
import { AppError } from "@mtm/domain/errors";
import { getDriver, type DriverRecord } from "@mtm/services";

/**
 * The driver a query names, or null when the books have nobody by that id.
 *
 * A stale `?driver=` chip must filter on nobody, not 500. Any other refusal —
 * the database down, a session that cannot read — is left to throw, so the
 * error page says so instead of pretending the driver was never there.
 */
export async function optionalDriver(id: string, day: BusinessDay): Promise<DriverRecord | null> {
  try {
    return await getDriver(id, day);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return null;
    throw error;
  }
}
