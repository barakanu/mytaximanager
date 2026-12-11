import { selectorRule } from "./selector-rule.mjs";

/**
 * No `as Route` outside `apps/web/src/lib/routes.ts`.
 *
 * `typedRoutes` checks every literal href against the pages that exist; a cast
 * switches that check off for the one address it touches. The web app held 67
 * of them, each building a record's page or a filtered screen by hand, and one
 * of them hid a link to `/revenues/null`. The builders now live in
 * `lib/routes.ts`, whose single cast takes a path the route table has checked;
 * everywhere else, this rule refuses the cast.
 */
export default selectorRule("An href is built in lib/routes.ts, never cast to a Route.", [
  {
    selector:
      "TSAsExpression[typeAnnotation.typeName.name='Route'], TSTypeAssertion[typeAnnotation.typeName.name='Route']",
    message:
      "Build the href in apps/web/src/lib/routes.ts: a cast to Route switches typedRoutes off for that address.",
  },
]);

/** The one file allowed to turn a checked path into a `Route`. */
export const ROUTE_BUILDERS = "apps/web/src/lib/routes.ts";
