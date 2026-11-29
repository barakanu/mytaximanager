import "server-only";

import { cache } from "react";
import {
  activityStartForDisplay,
  fleetSettingsForDisplay,
  operatingTermsForDisplay,
} from "@mtm/services";
import { readSignedInSession } from "@/lib/session";
import { type FleetTerms, adoptFleetTerms, fleetTermsOf } from "./fleet-terms";

/**
 * The stored terms and settings, read once per request and adopted for the
 * components that cannot wait for them (`fleet-terms.ts`).
 *
 * The display reads: a database that cannot be read still renders the page
 * that says so, in the seed's currency and zone, rather than no page at all.
 */
export const loadFleetTerms = cache(async (): Promise<FleetTerms> => {
  // Terms live behind RLS: the session is read, and so bound, before the three
  // reads (i18n calls this without going through `requireUser`).
  await readSignedInSession();

  const [terms, settings, activityStartsOn] = await Promise.all([
    operatingTermsForDisplay(),
    fleetSettingsForDisplay(),
    activityStartForDisplay(),
  ]);
  const fleet = fleetTermsOf(terms, settings, activityStartsOn);
  adoptFleetTerms(fleet);
  return fleet;
});
