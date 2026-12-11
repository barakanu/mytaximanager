import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePendingPasswordChange } from "@/lib/session";
import { signOut } from "@/app/actions/auth";
import { PendingSubmit } from "@/components/ui/action-form";
import { ChoosePasswordForm } from "@/features/auth/choose-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("forcedChangeTitle") };
}

/**
 * Where a session that still owes a password is held.
 *
 * Outside the application's layout on purpose: that layout, and every page and
 * action under it, refuses such a session and sends it here. The password was
 * either issued (a reset, a new account) or chosen and found too easy to
 * guess; the screen says which. It offers only two ways on — choose a
 * password, or sign out.
 */
export default async function ChangePasswordPage() {
  const session = await requirePendingPasswordChange();
  const t = await getTranslations();
  const issued = session.hasTemporaryPassword;

  return (
    <>
      <header>
        <h1 className="text-ink text-lg font-semibold text-balance">
          {t("auth.forcedChangeTitle")}
        </h1>
        <p className="text-ink-faint mt-2 text-sm" data-reason={issued ? "issued" : "guessable"}>
          {issued ? t("auth.forcedChangeSubtitle") : t("auth.forcedChangeGuessableSubtitle")}
        </p>
      </header>

      <ChoosePasswordForm issued={issued} />

      <form action={signOut} className="flex justify-center">
        <PendingSubmit variant="ghost" size="sm" icon="signOut" data-testid="sign-out">
          {t("nav.signOut")}
        </PendingSubmit>
      </form>
    </>
  );
}
