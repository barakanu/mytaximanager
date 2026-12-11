import { createHash } from "node:crypto";

/**
 * A mutation id the server derives rather than one the device minted: the
 * same every time it is asked for from the same seed, and a well-formed UUID
 * (version 8, "custom") no client mints, so it cannot collide with one.
 *
 * What makes a write that the server issues on the device's behalf — a revert
 * of one audit event, the repayment half of a retention — answer a second
 * request as a replay instead of writing twice. The seed names what it is
 * derived for (`revert:<event id>`), so two derivations from one id differ.
 */
export function derivedMutationId(seed: string): string {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
