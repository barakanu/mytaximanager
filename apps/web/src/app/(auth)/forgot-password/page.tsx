import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isEmailConfigured } from "@mtm/services";
import { supportContact } from "@/lib/platform-contact";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { ForgotPasswordForm } from "@/features/auth/password-recovery-forms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("forgotTitle") };
}

/**
 * A forgotten password: a link sent to the account's address. A deployment
 * that sends no mail says so rather than promise a link that never leaves,
 * and names whom to ask instead.
 */
export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth");
  const support = await supportContact();
  const mails = isEmailConfigured();
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-ink text-lg font-semibold text-balance">{t("forgotTitle")}</h1>
        {mails ? <p className="text-ink-muted text-sm">{t("forgotLead")}</p> : null}
      </header>
      {mails ? (
        <ForgotPasswordForm />
      ) : (
        <Notice tone="info" testId="reset-unavailable">
          {support.email
            ? t("forgotNoMail", { contact: support.email })
            : t("forgotNoMailNoContact")}
        </Notice>
      )}
      <p className="text-ink-faint text-sm">{t("forgotNoEmail")}</p>
      <p className="text-center text-sm">
        <TextLink href="/sign-in">{t("backToSignIn")}</TextLink>
      </p>
    </>
  );
}
