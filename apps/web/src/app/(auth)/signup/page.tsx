import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { TRIAL_DAYS } from "@mtm/domain";
import { between } from "@/components/domain/row-parts";
import { TextLink } from "@/components/ui/text-link";
import { readSignedInSession } from "@/lib/session";
import { SignupForm } from "@/features/auth/signup-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing");
  return { title: t("signupTitle") };
}

export default async function SignupPage() {
  if (await readSignedInSession()) redirect("/today");

  const t = await getTranslations("marketing");
  const common = await getTranslations("common");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-lg font-medium">{t("signupTitle")}</h1>
        <p className="text-ink-muted text-sm">{t("signupLead", { days: TRIAL_DAYS })}</p>
      </header>
      <SignupForm />
      <p className="text-ink-muted text-sm">
        {t("signupHaveAccount")} <TextLink href="/sign-in">{t("ctaSignIn")}</TextLink>
        {between(common("separator"))}
        <TextLink href="/terms">{t("termsTitle")}</TextLink>
      </p>
    </div>
  );
}
