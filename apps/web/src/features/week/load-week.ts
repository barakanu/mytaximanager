import { cache } from "react";
import { weekStatement } from "@mtm/services";

/**
 * One week statement per request: the copy button and the body stream apart,
 * each in its own Suspense boundary, and read the same week.
 */
export const loadWeek = cache(weekStatement);
