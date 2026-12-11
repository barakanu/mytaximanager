import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { passwordResetHolder } from "@mtm/services";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { ResetPasswordForm } from "@/features/auth/password-recovery-forms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("resetTitle") };
}

/** The page a password link opens: a new password, or why the link no longer works. */
export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const t = await getTranslations("auth");
  const holder = await passwordResetHolder(token);
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-ink text-lg font-semibold text-balance">{t("resetTitle")}</h1>
        {holder ? (
          <p className="text-ink-muted text-sm">{t("resetFor", { name: holder.name })}</p>
        ) : null}
      </header>
      {holder ? (
        <>
          <ResetPasswordForm token={token} />
          <p className="text-ink-faint text-sm">{t("resetConsequence")}</p>
        </>
      ) : (
        <Notice tone="warning" testId="reset-expired">
          {t("resetLinkInvalid")}
        </Notice>
      )}
      <p className="text-center text-sm">
        <TextLink href={holder ? "/sign-in" : "/forgot-password"}>
          {holder ? t("backToSignIn") : t("resetAskAgain")}
        </TextLink>
      </p>
    </>
  );
}
