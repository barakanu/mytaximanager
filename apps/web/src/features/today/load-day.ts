import { cache } from "react";
import { dayStatus } from "@mtm/services";

/**
 * One read of the day per request: the copy button in the header and the
 * body stream apart, each in its own Suspense boundary, and read the same
 * day's motorcycles.
 */
export const loadDay = cache(dayStatus);
