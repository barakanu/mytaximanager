import { selectorRule } from "./selector-rule.mjs";

/**
 * An `AppError` is built by a factory in `packages/domain/src/errors.ts`, never
 * at a call site.
 *
 * The factories are where a code meets its status: `CONFLICT` is 409, except
 * for a spent quota (429) and a full credential queue (503), and the device's
 * queue reads the pair to decide between "retry later" and "drop for good". An
 * inline `new AppError({ status: 429 … })` was how the second spelling of one
 * of those arrived; a subclass is the same constructor under another name.
 * The one file allowed to call the constructor is the one that defines it.
 */
export default selectorRule("An AppError is built by a factory in @mtm/domain/errors.", [
  {
    selector: "NewExpression[callee.name='AppError']",
    message:
      "Build an AppError through a factory of @mtm/domain/errors (notFound, conflict, invalidInput, …); add one there if none fits.",
  },
  {
    selector: ":matches(ClassDeclaration, ClassExpression)[superClass.name='AppError']",
    message:
      "A subclass of AppError is a second constructor: add a factory to @mtm/domain/errors instead.",
  },
]);

/** The module that defines the error and its factories; its test builds through them too. */
export const APP_ERROR_HOME = "packages/domain/src/errors.ts";
