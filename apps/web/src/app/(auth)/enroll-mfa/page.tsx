import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePendingMfaEnrollment } from "@/lib/session";
import { signOut } from "@/app/actions/auth";
import { PendingSubmit } from "@/components/ui/action-form";
import { EnrollMfaChoice } from "@/features/auth/enroll-mfa-choice";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("enrollMfaTitle") };
}

/**
 * Where a session that still owes a second factor is held — a manager, an
 * operator, or any account while the platform requires one of everyone —
 * and this account has none.
 *
 * Outside the application layout on purpose: that layout refuses such a
 * session and sends it here. Password first, then this screen — never the
 * books.
 */
export default async function EnrollMfaPage() {
  await requirePendingMfaEnrollment();
  const t = await getTranslations();

  return (
    <>
      <header>
        <h1 className="text-ink text-lg font-semibold text-balance">{t("auth.enrollMfaTitle")}</h1>
        <p className="text-ink-faint mt-2 text-sm">{t("auth.enrollMfaSubtitle")}</p>
      </header>

      <EnrollMfaChoice />

      <form action={signOut} className="flex justify-center">
        <PendingSubmit variant="ghost" size="sm" icon="signOut" data-testid="sign-out">
          {t("nav.signOut")}
        </PendingSubmit>
      </form>
    </>
  );
}
