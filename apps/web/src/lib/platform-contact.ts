import "server-only";

import {
  type PaymentChannels,
  type SupportContact,
  paymentChannelsOf,
  supportContactOf,
} from "@mtm/domain";
import { platformProfile } from "@mtm/services";

/**
 * How a fleet pays the platform and reaches it: what the operator wrote in the
 * console (`/admin/profile`), so no account number or telephone is committed.
 *
 * Each value is optional. A screen that has none of them says whom to write
 * to instead, and the console still records whatever arrives.
 */

export async function paymentChannels(): Promise<PaymentChannels> {
  return paymentChannelsOf(await platformProfile());
}

/** Where a customer asks for help: the support address and number, else the legal address. */
export async function supportContact(): Promise<SupportContact> {
  return supportContactOf(await platformProfile());
}
