/**
 * Node / worker / Next instrumentation entry.
 *
 * Names this process in every reported line. Nothing is sent off the machine:
 * a failure is the JSON line `captureException` writes.
 */

import { arm } from "./state";

/** Names this process in every reported line. The first call wins. */
export async function initObservability(options: { readonly service: string }): Promise<void> {
  arm(options.service);
}
