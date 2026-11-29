import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { factorsForMfaPending } from "@mtm/services";
import { readMfaPendingToken } from "@/lib/mfa-pending";
import { PasskeyPrompt } from "@/features/auth/passkey-prompt";
import { MfaFactorChoice } from "@/features/auth/mfa-factor-choice";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("mfaTitle") };
}

/**
 * Password accepted; a second factor still owed before a session opens.
 *
 * No session cookie yet — only the short-lived MFA-pending cookie.
 */
export default async function MfaPage() {
  const pending = await readMfaPendingToken();
  if (!pending) redirect("/sign-in");
  const t = await getTranslations();
  let factors: { passkey: boolean; totp: boolean };
  try {
    factors = await factorsForMfaPending(pending);
  } catch {
    redirect("/sign-in");
  }

  if (factors.passkey && factors.totp) {
    return (
      <>
        <header>
          <h1 className="text-ink text-lg font-semibold text-balance">{t("auth.mfaTitle")}</h1>
          <p className="text-ink-faint mt-2 text-sm">{t("auth.mfaChooseSubtitle")}</p>
        </header>
        <MfaFactorChoice />
      </>
    );
  }

  if (factors.totp && !factors.passkey) {
    return (
      <>
        <header>
          <h1 className="text-ink text-lg font-semibold text-balance">
            {t("auth.totpAssertTitle")}
          </h1>
          <p className="text-ink-faint mt-2 text-sm">{t("auth.totpAssertSubtitle")}</p>
        </header>
        <MfaFactorChoice initial="totp" only="totp" />
      </>
    );
  }

  return (
    <>
      <header>
        <h1 className="text-ink text-lg font-semibold text-balance">{t("auth.mfaTitle")}</h1>
        <p className="text-ink-faint mt-2 text-sm">{t("auth.passkeyAssertSubtitle")}</p>
      </header>
      <PasskeyPrompt kind="assert" />
    </>
  );
}
