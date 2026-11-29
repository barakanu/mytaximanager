import { selectorRule } from "./selector-rule.mjs";

/**
 * A page of the application is reached through the router, never by writing
 * the window's location.
 *
 * `location.assign("/today")` and `location.href = "/today"` reload the
 * document: the offline queue's open page is thrown away with whatever it had
 * not sent, and the service worker serves the shell again. `redirect()` while
 * rendering and `useRouter().push()` in a handler keep the page. Next's own
 * lint rule refused the two spellings for a relative destination; oxlint's
 * Next rules do not carry that one, so the two are refused here, whatever the
 * destination — nothing in the application leaves for another site this way.
 */
const MESSAGE =
  "Navigate with redirect() while rendering, or useRouter().push() in a handler: writing the location reloads the document.";

const LOCATION = (side) =>
  `:matches([${side}.object.name='location'], [${side}.object.property.name='location'])`;

export default selectorRule("A page is reached through the router, not the window's location.", [
  {
    selector: `CallExpression[callee.property.name='assign']${LOCATION("callee")}`,
    message: MESSAGE,
  },
  {
    selector: `AssignmentExpression[left.property.name='href']${LOCATION("left")}`,
    message: MESSAGE,
  },
]);
