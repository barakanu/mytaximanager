import { fileURLToPath } from "node:url";

/**
 * Loads the checkout's `.env` for a script run by hand.
 *
 * Never overrides a variable already in the environment. The migrate image
 * passes DATABASE_URL and DATABASE_ADMIN_URL in and ships no dotenv — it is
 * external to the bundle — so a missing module is the expected answer there,
 * and the script's own "is not set" message names what is wrong far better
 * than ERR_MODULE_NOT_FOUND would. Anything else dotenv throws is real.
 */
export async function loadCheckoutEnv(): Promise<void> {
  try {
    const { config } = await import("dotenv");
    config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)), quiet: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
  }
}
