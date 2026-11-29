/**
 * Prints a VAPID key pair for `.env`, the way `.env.example` says to get one.
 *
 * `web-push` is CommonJS: it has no named ESM export, so the pair is read off
 * the default import — the same way `src/notifications/push.ts` uses it. The
 * private key is a secret; it is written to stdout and nowhere else.
 */
import webpush from "web-push";

const keys = webpush.generateVAPIDKeys();
process.stdout.write(`VAPID_PUBLIC_KEY="${keys.publicKey}"\n`);
process.stdout.write(`VAPID_PRIVATE_KEY="${keys.privateKey}"\n`);
