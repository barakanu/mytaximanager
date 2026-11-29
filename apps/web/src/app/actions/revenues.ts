"use server";

import { voidRevenue } from "@mtm/services";
import { managerForAction } from "@/lib/session";
import { voidEntry } from "@/lib/form-action";

/**
 * Server actions for the day's takings.
 *
 * Takings are recorded and corrected through the offline queue (`/api/sync`);
 * a void is the one act on them that is done from a form.
 */

export const voidRevenueEntry = voidEntry("revenue.void.failed", managerForAction, (input, user) =>
  voidRevenue(input.id, input.reason, user),
);
