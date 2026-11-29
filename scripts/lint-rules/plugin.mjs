/**
 * The repository's own lint rules, as the one plugin oxlint loads
 * (`jsPlugins` in `oxlint.config.ts`).
 *
 * These catch real failure modes (ledger integrity, serialisation bugs,
 * clock-skew, wrong week source, test isolation). Style and naming habits
 * are not enforced here.
 */

import appErrorFactories from "./app-error-factories.mjs";
import noClockRead from "./no-clock-read.mjs";
import noCompiledWeek from "./no-compiled-week.mjs";
import noFunctionsToClientComponents from "./no-functions-to-client-components.mjs";
import noLocationNavigation from "./no-location-navigation.mjs";
import noRawDateInput from "./no-raw-date-input.mjs";
import oneLedgerWriter from "./one-ledger-writer.mjs";
import noRouteCasts from "./route-casts.mjs";
import testsStubEnv from "./tests-stub-env.mjs";
import unitTests from "./unit-tests.mjs";

export default {
  meta: { name: "mtm" },
  rules: {
    "app-error-factories": appErrorFactories,
    "no-clock-read": noClockRead,
    "no-compiled-week": noCompiledWeek,
    "no-functions-to-client-components": noFunctionsToClientComponents,
    "no-location-navigation": noLocationNavigation,
    "no-raw-date-input": noRawDateInput,
    "no-route-casts": noRouteCasts,
    "one-ledger-writer": oneLedgerWriter,
    "tests-stub-env": testsStubEnv,
    "unit-tests": unitTests,
  },
};
