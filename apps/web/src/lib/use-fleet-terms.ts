import { useTimeZone } from "next-intl";
import { type FleetTerms, fleetTerms } from "@/lib/fleet-terms";

/**
 * The fleet's terms, in a component — server or client, but not async
 * (`lib/fleet-terms.ts` says how they get there). The zone is asked first: on
 * the server that waits for the request's configuration, which read and
 * adopted the stored terms.
 */
export function useFleetTerms(): FleetTerms {
  useTimeZone();
  return fleetTerms();
}
