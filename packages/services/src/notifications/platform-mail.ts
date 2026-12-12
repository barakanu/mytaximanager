import {
  type Locale,
  DEFAULT_LOCALE,
  createTranslator,
  toSupportedLocale,
} from "@mtm/platform/i18n";
import { operatorNotifyAddressOf } from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { platformProfile } from "../platform/profile";
import { sendEmail } from "./email";

/**
 * The platform's own mail: what it sends a person outside any fleet's
 * reminders — the link to choose a new password, the notice that it changed,
 * a welcome, a payment confirmed or not found — and what it tells the
 * operator: a fleet opened, a payment declared, a test of the relay.
 *
 * Each message is written in the reader's language from the `platformMail`
 * catalogue and signed with the product's name. Nothing here throws: mail is
 * a courtesy around an act that already happened, and a relay that is down
 * is a line in the log, not a refused signup.
 */

/** Every message the platform sends, by the catalogue keys of its subject and body. */
const MESSAGES = {
  welcome: { subject: "welcome.subject", body: "welcome.body" },
  passwordReset: { subject: "passwordReset.subject", body: "passwordReset.body" },
  emailVerify: { subject: "emailVerify.subject", body: "emailVerify.body" },
  passwordChanged: { subject: "passwordChanged.subject", body: "passwordChanged.body" },
  paymentConfirmed: { subject: "paymentConfirmed.subject", body: "paymentConfirmed.body" },
  paymentRejected: { subject: "paymentRejected.subject", body: "paymentRejected.body" },
  trialExtended: { subject: "trialExtended.subject", body: "trialExtended.body" },
  operatorSignup: { subject: "operatorSignup.subject", body: "operatorSignup.body" },
  operatorPaymentDeclared: {
    subject: "operatorPaymentDeclared.subject",
    body: "operatorPaymentDeclared.body",
  },
  operatorFeedback: {
    subject: "operatorFeedback.subject",
    body: "operatorFeedback.body",
  },
  operatorTest: { subject: "operatorTest.subject", body: "operatorTest.body" },
} as const;

type PlatformMessage = keyof typeof MESSAGES;

type Values = Record<string, string | number>;

/** The public origin links are built on (`APP_URL`), without a trailing slash. */
export function appOrigin(environment: NodeJS.ProcessEnv = process.env): string {
  const base = environment.APP_URL ?? "https://localhost:3010";
  let end = base.length;
  while (end > 0 && base.charAt(end - 1) === "/") end -= 1;
  return base.slice(0, end);
}

/**
 * Where the operator is told about the platform's events: the notify address
 * the console holds, else the legal one. Null when neither is written: the
 * console still shows everything.
 */
async function operatorAddress(): Promise<string | null> {
  return operatorNotifyAddressOf(await platformProfile());
}

async function compose(
  message: PlatformMessage,
  locale: Locale,
  values: Values,
): Promise<{ subject: string; text: string; sender: string }> {
  const t = await createTranslator(locale, "platformMail");
  const app = await createTranslator(locale, "app");
  return {
    subject: t(MESSAGES[message].subject, values),
    text: `${t(MESSAGES[message].body, values)}\n\n${t("signature", { app: app("name") })}`,
    sender: app("name"),
  };
}

/** Sends one platform message to one person, in their language. Never throws. */
export async function sendPlatformMail(
  message: PlatformMessage,
  to: string | null | undefined,
  locale: string | null | undefined,
  values: Values,
): Promise<boolean> {
  if (!to) return false;
  try {
    const { subject, text, sender } = await compose(
      message,
      toSupportedLocale(locale ?? DEFAULT_LOCALE),
      values,
    );
    const { sent } = await sendEmail({ to: [to], subject, text }, sender);
    return sent;
  } catch (error) {
    log("error", "platform.mail.failed", { message, error: errorName(error) });
    return false;
  }
}

/** Tells the operator, in the platform's default language. Never throws. */
export async function tellOperator(
  message: "operatorSignup" | "operatorPaymentDeclared" | "operatorFeedback",
  values: Values,
): Promise<boolean> {
  return sendPlatformMail(message, await operatorAddress(), DEFAULT_LOCALE, {
    console: `${appOrigin()}/admin`,
    ...values,
  });
}
