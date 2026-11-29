import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { enumLabel } from "@mtm/platform/i18n";
import { invitationForToken } from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { hrefWith, inviteReturnPath } from "@/lib/routes";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { JoinForm, JoinWithNewAccountForm } from "@/features/accounts/invitation-forms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("invitations");
  return { title: t("pageTitle") };
}

/**
 * The page an invitation link opens: who invites whom into which fleet, and
 * the way in — with the account already signed in, or with one of the
 * invitee's own.
 */
export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations();
  const locale = await getLocale();
  const invitation = await invitationForToken(token);
  const user = await readCurrentUser();

  if (!invitation || invitation.state !== "open") {
    return (
      <>
        <h1 className="text-ink text-lg font-semibold">{t("invitations.pageTitle")}</h1>
        <Notice tone="warning" testId="invitation-closed">
          {t(
            invitation?.state === "used"
              ? "invitations.stateUsed"
              : invitation?.state === "expired"
                ? "invitations.stateExpired"
                : invitation?.state === "revoked"
                  ? "invitations.stateRevoked"
                  : "invitations.linkInvalid",
          )}
        </Notice>
        <p className="text-center text-sm">
          <TextLink href="/sign-in">{t("auth.backToSignIn")}</TextLink>
        </p>
      </>
    );
  }

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-ink text-lg font-semibold text-balance">
          {t("invitations.heading", { fleet: invitation.fleetName })}
        </h1>
        <p className="text-ink-muted text-sm">
          {t("invitations.offer", {
            inviter: invitation.inviterName,
            fleet: invitation.fleetName,
            // A role inside a sentence is a common noun: "comme associé".
            role: enumLabel(t, "role", invitation.role).toLocaleLowerCase(locale),
          })}
        </p>
        <p className="text-ink-faint text-sm">{t("invitations.mfaHint")}</p>
      </header>
      {user ? (
        <>
          <p className="text-ink-muted text-sm">
            {t("invitations.signedInAs", { name: user.name })}
          </p>
          <JoinForm token={token} fleetName={invitation.fleetName} />
        </>
      ) : (
        <>
          <JoinWithNewAccountForm token={token} />
          <p className="text-ink-faint text-sm">{t("invitations.haveAccount")}</p>
          <p className="text-center text-sm">
            <TextLink
              href={hrefWith("/sign-in", { next: inviteReturnPath(token) })}
              data-testid="invite-sign-in"
            >
              {t("auth.signIn")}
            </TextLink>
          </p>
        </>
      )}
    </>
  );
}
