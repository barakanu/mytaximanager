/**
 * Prints a VAPID key pair for `.env`, the way `.env.example` says to get one.
 *
 * `web-push` 4 is an ECMAScript module and publishes named exports. The
 * private key is a secret; it is written to stdout and nowhere else.
 */
import { generateVAPIDKeys } from "web-push";

const keys = generateVAPIDKeys();
process.stdout.write(`VAPID_PUBLIC_KEY="${keys.publicKey}"\n`);
process.stdout.write(`VAPID_PRIVATE_KEY="${keys.privateKey}"\n`);
