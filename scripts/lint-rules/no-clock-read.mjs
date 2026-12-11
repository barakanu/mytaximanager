/**
 * A package's code takes the time from its caller; it does not read the clock.
 *
 * "What day is it" read inside a body is how a void made across midnight
 * landed on one day in the balances and on the next in the reports: two
 * readings, one operation. It is also how a rule becomes untestable at the
 * edges that matter — the last minute of a window, the first day of a month —
 * without faking the process's clock for everything else in the test. So the
 * time arrives as `now` (an instant) or `today` (a business day), and the
 * clock is read where a request or a job starts.
 *
 * Reported: `new Date()` with no argument, `Date()` and `Date.now()`.
 *
 * With `{ edges: true }` (every package but the domain), two places are where
 * the clock may enter, because they are the caller's to replace:
 *
 * - a parameter's default value, `now: Date = new Date()` — the entry point
 *   a job or a request calls without it, and a test calls with it;
 * - a function whose whole body is the reading, `() => Date.now()` — a clock
 *   handed on as a value, to be swapped for a fake one.
 *
 * The domain takes neither: it is given the time by whoever calls it.
 */
export default {
  meta: {
    type: "problem",
    docs: { description: "The time is a parameter; a body does not read the clock." },
    schema: [
      {
        type: "object",
        properties: { edges: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
    messages: {
      read: "Take `now` (or `today`) from the caller: a body that reads the clock cannot be tested at a boundary, and two readings in one operation can fall on two days.",
      readInDomain:
        "The domain is given the time: take `now` or `today` as a parameter, and let the caller read the clock.",
    },
  },
  create(context) {
    const edges = context.options[0]?.edges ?? false;

    function check(node) {
      if (edges && (isDefaultOfParameter(node) || isWholeBodyOfArrow(node))) return;
      context.report({ node, messageId: edges ? "read" : "readInDomain" });
    }

    return {
      "NewExpression[callee.name='Date'][arguments.length=0]": check,
      "CallExpression[callee.name='Date']": check,
      "CallExpression[callee.type='MemberExpression'][callee.object.name='Date'][callee.property.name='now']":
        check,
    };
  },
};

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const PATTERNS = new Set(["ObjectPattern", "ArrayPattern", "Property", "AssignmentPattern"]);

/** `now = new Date()` in a function's parameters, destructured or not. */
function isDefaultOfParameter(node) {
  const pattern = node.parent;
  if (pattern?.type !== "AssignmentPattern" || pattern.right !== node) return false;
  let child = pattern;
  let parent = pattern.parent;
  // A default inside a destructured parameter: climb to the parameter itself.
  while (parent && PATTERNS.has(parent.type)) {
    child = parent;
    parent = parent.parent;
  }
  // A constructor's `private now = new Date()` parameter property.
  if (parent?.type === "TSParameterProperty") {
    child = parent;
    parent = parent.parent;
  }
  return Boolean(parent && FUNCTIONS.has(parent.type) && parent.params.includes(child));
}

/** `() => Date.now()`: the clock itself, handed on as a value. */
function isWholeBodyOfArrow(node) {
  return node.parent?.type === "ArrowFunctionExpression" && node.parent.body === node;
}
