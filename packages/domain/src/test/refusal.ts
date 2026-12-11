import { expect } from "vitest";

/**
 * Matches a `DomainRefusal` carrying `messageKey`, for `toThrow`.
 *
 * What a refusal is about is its key, never its class: every rule throws the
 * same class, so a test that only names the class proves that something said
 * no, not that the right thing did.
 */
export function refusal(messageKey: string) {
  return expect.objectContaining({ name: "DomainRefusal", messageKey });
}
