/**
 * Whether a password may be stored.
 *
 * Local guessable rules first (cheap, no I/O), then the breached-password
 * corpus (k-anonymity range API). A corpus that cannot be reached is a
 * refusal — fail closed — so a network outage never silently stores a
 * password that was already leaked.
 */

import { passwordIsGuessable } from "@mtm/domain";
import { invalidInput, serviceUnavailable } from "@mtm/domain/errors";
import { BreachedPasswordCheckFailed, passwordIsBreached } from "@mtm/platform/security";

export async function assertPasswordMayBeStored(
  password: string,
  identifiers: readonly (string | null | undefined)[],
  field: string = "password",
): Promise<void> {
  if (passwordIsGuessable(password, identifiers)) {
    throw invalidInput("validation.passwordGuessable", "The password is too easy to guess", {
      field,
    });
  }

  try {
    if (await passwordIsBreached(password)) {
      throw invalidInput(
        "validation.passwordBreached",
        "The password appears in a public breach corpus",
        { field },
      );
    }
  } catch (error) {
    if (error instanceof BreachedPasswordCheckFailed) {
      throw serviceUnavailable(
        "validation.passwordBreachCheckFailed",
        "The breached-password check could not be completed",
      );
    }
    throw error;
  }
}
