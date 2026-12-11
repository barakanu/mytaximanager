/**
 * A rule made of esquery selectors, under a name of its own.
 *
 * `no-restricted-syntax` takes the same selectors, but flat config gives a file
 * one value per rule: a later block that sets it replaces what an earlier block
 * set, and the web app's blocks already restate each other's entries for that
 * reason. A refusal that spans the tree — `new AppError`, `export *`, an
 * environment assigned in a test — written there would have to be restated in
 * every block that sets the rule for reasons of its own, and dropped silently
 * by the next block that forgot. Under a name of its own, each convention is
 * configured once, on the files it is about, and silenced by that name on the
 * one line that is the exception.
 *
 * `entries` are `{ selector, message }`, as `no-restricted-syntax` takes them.
 */
export function selectorRule(description, entries) {
  return {
    meta: { type: "problem", docs: { description }, schema: [] },
    create(context) {
      return Object.fromEntries(
        entries.map(({ selector, message }) => [
          selector,
          (node) => context.report({ node, message }),
        ]),
      );
    },
  };
}
