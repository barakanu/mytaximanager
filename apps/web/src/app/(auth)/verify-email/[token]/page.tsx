import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { confirmEmailVerification, describeFailure } from "@mtm/services";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("emailVerifyTitle") };
}

/** The page a proof link opens: the address is proved, or the link no longer works. */
export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("auth");
  let proved = false;
  try {
    await confirmEmailVerification(token);
    proved = true;
  } catch (error) {
    const failure = describeFailure(error, "auth.emailVerify.confirm.failed");
    if (failure.messageKey !== "auth.emailVerifyInvalid") throw error;
  }
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-ink text-lg font-semibold text-balance">{t("emailVerifyTitle")}</h1>
      </header>
      {proved ? (
        <Notice tone="positive" testId="email-verified">
          {t("emailVerifyDone")}
        </Notice>
      ) : (
        <Notice tone="warning" testId="email-verify-invalid">
          {t("emailVerifyInvalid")}
        </Notice>
      )}
      <p className="text-center text-sm">
        <TextLink href="/sign-in">{t("backToSignIn")}</TextLink>
      </p>
    </>
  );
}
