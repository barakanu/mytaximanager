import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { resolveTrustedDevice } from "@mtm/services";
import { readSignedInSession } from "@/lib/session";
import { readDeviceToken } from "@/lib/device";
import { safeInviteNext } from "@/lib/routes";
import { flagParam } from "@/lib/search-params";
import { between } from "@/components/domain/row-parts";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { SignInForm } from "@/features/auth/sign-in-form";
import { UnlockForm } from "@/features/auth/unlock-form";
import { ForgetOfflinePages } from "@/features/auth/forget-offline-pages";
import { signInNotice } from "./notice";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("signInTitle") };
}

/**
 * What a redirect here is allowed to say.
 *
 * A closed list rather than a key read from the URL: anything else would let a
 * link put an arbitrary sentence from the catalogue on the sign-in page, which
 * is where somebody is most willing to believe one.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    password?: string | string[];
    notice?: string | string[];
    next?: string | string[];
  }>;
}) {
  // Someone already signed in has no reason to see this form again — nor has
  // someone who still owes a password: "/" sends them to choose it.
  if (await readSignedInSession()) redirect("/");

  const t = await getTranslations("auth");
  const common = await getTranslations("common");

  // A browser that has been here before, on an account that has set a code,
  // gets the short way in. `?password=1` is the way out of it, for the person
  // who wants their password or is not the owner of the phone.
  const params = await searchParams;
  const wantsPassword = flagParam(params.password);
  const token = wantsPassword ? null : await readDeviceToken();
  const device = token ? await resolveTrustedDevice(token) : null;
  const next = typeof params.next === "string" ? safeInviteNext(params.next) : null;

  const notice = signInNotice(params.notice);

  return (
    <>
      <ForgetOfflinePages />
      <header>
        <h1 className="text-ink text-lg font-semibold text-balance">
          {device ? t("pinTitle") : t("signInTitle")}
        </h1>
        {/* Whose code this screen asks for: the subtitle, where a title's
            explanation belongs, rather than a hint squeezed under the field.
            The password screen has none: "Accédez au suivi de la flotte" said
            again what the line under the wordmark says two rows above. */}
        {device ? (
          <p className="text-ink-faint mt-2 text-sm" data-testid="sign-in-subtitle">
            {t("unlockAs", { name: device.name })}
          </p>
        ) : null}
      </header>

      {notice ? (
        <Notice tone={notice.tone} role="status">
          {notice.messageKey === "signedOutEverywhere"
            ? (await getTranslations("settings"))("signOutEverywhereDone")
            : t(notice.messageKey)}
        </Notice>
      ) : null}

      {device ? <UnlockForm /> : <SignInForm next={next} />}

      <p className="text-center text-sm">
        <TextLink href="/" data-testid="sign-in-home">
          {t("backHome")}
        </TextLink>
        {between(common("separator"))}
        <TextLink href="/privacy">{t("privacyLink")}</TextLink>
      </p>
    </>
  );
}
