import { cache } from "react";
import { monthStatement } from "@mtm/services";

/**
 * One month statement per request: the copy button and the body stream apart,
 * each in its own Suspense boundary, and read the same month.
 */
export const loadStatement = cache(monthStatement);
