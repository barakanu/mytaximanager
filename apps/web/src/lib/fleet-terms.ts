import {
  type BusinessDay,
  type CurrencyTerms,
  DEFAULT_FLEET_SETTINGS,
  type FixedRate,
  type FleetSettings,
  OPERATION,
  type OperatingTerms,
  foreignCurrencyOf,
} from "@mtm/domain";

/**
 * The fleet's terms as the screens need them: the currency every figure is
 * in, the one a partner's money is sent in, the fleet's zone, and what a
 * manager tunes (the thresholds a figure is coloured by, the windows a date
 * is flagged within).
 *
 * All of it is stored and edited from Settings,
 * so none of it is a constant a component can import — and a figure must still
 * be formatted on the server, in a component that is not async, several times
 * a page. So the deployment's terms, which are the same for every request,
 * are held here as the process last read them:
 *
 * - On the server, `i18n/request.ts` reads them (`loadFleetTerms`) for every
 *   request before any translation or format is resolved, and adopts them.
 *   `useFleetTerms` (`use-fleet-terms.ts`) asks next-intl for the request's
 *   zone first, which waits for that read: a component never sees terms
 *   older than its request's.
 * - In the browser, and in the server's rendering of client components,
 *   `FleetTermsProvider` in the root layout adopts the terms the server read,
 *   before anything under it renders.
 *
 * An async server component reads `loadFleetTerms()` itself; a function that
 * is not a component reads `fleetTerms()`, called from something that has
 * already asked next-intl for a translation or a format.
 */
export interface FleetTerms {
  readonly currency: CurrencyTerms;
  /** The currency the operation is pegged to, when it is pegged to one. */
  readonly foreignCurrency: CurrencyTerms | null;
  /**
   * The fixed parity itself, when there is one: what turns a foreign debit
   * into the amount received (`foreignToOperating`). Null when the fleet is
   * pegged to nothing.
   */
  readonly fixedRate: FixedRate | null;
  readonly timeZone: string;
  readonly settings: FleetSettings;
  /**
   * The business's first day: the floor of every date field and calendar
   * (`DateField`). `null` until it has been read, or when it cannot be, and
   * a field then has no floor rather than a wrong one.
   */
  readonly activityStartsOn: BusinessDay | null;
}

export function fleetTermsOf(
  terms: OperatingTerms,
  settings: FleetSettings,
  activityStartsOn: BusinessDay | null,
): FleetTerms {
  return {
    currency: terms.currency,
    foreignCurrency: foreignCurrencyOf(terms),
    fixedRate: terms.fixedRate ?? null,
    timeZone: terms.timeZone,
    settings,
    activityStartsOn,
  };
}

/** The seed of a new database, until the stored terms have been read once. */
let latest: FleetTerms = fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, null);

/** Holds the terms just read, for every reader in this process (or this browser). */
export function adoptFleetTerms(terms: FleetTerms): void {
  latest = terms;
}

/** The terms as last read, for a function that is not a component. */
export function fleetTerms(): FleetTerms {
  return latest;
}
