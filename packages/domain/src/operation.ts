import { EXAMPLE_TERMS, assertValidOperationSeed, type OperationSeed } from "./operating-terms";

/**
 * ┌──────────────────────────────────────────────────────────────────────────┐
 * │  This is the example seed used when a demo fleet is provisioned.         │
 * └──────────────────────────────────────────────────────────────────────────┘
 *
 * Everything that differs between one motorcycle-taxi operation and another
 * lives here: where it runs, which days a driver owes the takings, which
 * currency the money is in, and what a full day is worth.
 *
 * It is a typed constant rather than a handful of environment variables on
 * purpose. A time zone typed into a `.env` is a string nobody checks until a
 * date lands on the wrong day; here it is checked when the project compiles.
 *
 * SaaS signup creates fleets and writes their operating terms. This constant
 * remains the example `OperationSeed` for demos, local seeds and tests. Once a
 * fleet has been created, its row is the source: the time zone, the currency,
 * the peg and the two motorcycle defaults are read from it and edited from
 * Settings. The working week is the screens' too: `workingDays` seeds it and
 * is read nowhere else.
 *
 * `EXAMPLE_TERMS` holds worked examples — a six-day week, a currency with
 * centavos, a fleet that keeps no maintenance fund — so a new deployment can
 * start from something recognisable instead of a blank object.
 *
 * To adapt a demo seed, replace the line below with your own terms:
 *
 *     export const OPERATION: OperationSeed = {
 *       timeZone: "America/Sao_Paulo",
 *       workingDays: MONDAY_TO_SATURDAY,
 *       currency: { code: "BRL", minorUnitExponent: 2 },
 *       defaultDailyTarget: 8000,      // 80.00 BRL, in centavos
 *       defaultMaintenanceShare: 1500, // 15.00 BRL
 *     };
 *
 * Then deploy a new database (or, in development, run `pnpm db:seed` on an
 * empty one). No other source file needs to change: every screen, report and
 * rule reads the stored terms. A running fleet changes its zone, its peg or —
 * before any money is recorded — its currency from Settings. The tests
 * are another matter. The domain's tests hold under any terms; the services
 * integration suite, the export goldens
 * (`packages/services/tests/reporting/golden/`) and the web's statement and
 * message renderings are written for the example these terms start from — a
 * Monday-to-Friday week, a currency with no subunit — and must be brought
 * along with it.
 *
 * The working day is always `timeZone`'s calendar day — never the reader's —
 * because a payment handed over at dusk belongs to the day the driver worked,
 * whichever continent the figures are later read from. At runtime read it
 * from the stored terms (`operatingTerms()` in the services), never from here.
 */
export const OPERATION: OperationSeed = EXAMPLE_TERMS.pegged;
assertValidOperationSeed(OPERATION);
