import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SESSION_LIFETIME_DAYS } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { readSignedInSession } from "@/lib/session";
import { BuildFooter } from "@/components/layout/build-footer";
import { PrivacyBack } from "@/features/settings/privacy-back";
import { operatorLegalIdentity } from "@/lib/operator-legal";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("privacy");
  return { title: t("title") };
}

/** The notice's sections, in reading order: each one's heading and paragraph. */
const SECTIONS = [
  { title: "controllerTitle", body: "controllerBody" },
  { title: "purposesTitle", body: "purposesBody" },
  { title: "ledgerTitle", body: "ledgerBody" },
  { title: "accountsTitle", body: "accountsBody" },
  { title: "filesTitle", body: "filesBody" },
  { title: "billingTitle", body: "billingBody" },
  { title: "mailTitle", body: "mailBody" },
  { title: "pushTitle", body: "pushBody" },
  { title: "retentionTitle", body: "retentionBody" },
  { title: "rightsTitle", body: "rightsBody" },
] as const satisfies readonly {
  title: NamespaceKey<"privacy">;
  body: NamespaceKey<"privacy">;
}[];

export default async function PrivacyPage() {
  const t = await getTranslations("privacy");
  // Where "back" goes when the history cannot say: someone signed in came from
  // the settings, anyone else from the sign-in screen.
  const signedIn = (await readSignedInSession()) !== null;
  const legal = await operatorLegalIdentity();

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-8 px-6 py-12">
      <main className="flex flex-1 flex-col gap-8">
        <div>
          <PrivacyBack fallback={signedIn ? "/settings" : "/sign-in"}>{t("back")}</PrivacyBack>
          <h1 className="display text-ink mt-4 text-xl text-balance">{t("title")}</h1>
          <p className="text-ink-muted mt-3 text-sm">{t("intro")}</p>
        </div>

        {SECTIONS.map((section) => (
          <section key={section.title} className="flex flex-col gap-2">
            <h2 className="text-ink text-sm font-semibold">{t(section.title)}</h2>
            <p className="text-ink-faint text-sm">
              {t(section.body, { days: SESSION_LIFETIME_DAYS })}
            </p>
            {section.title === "controllerTitle" && legal.complete ? (
              <p className="text-ink-faint text-sm">
                {t("controllerIdentity", {
                  operator: legal.operator!,
                  email: legal.email!,
                  address: legal.address!,
                })}
              </p>
            ) : null}
          </section>
        ))}
      </main>
      <BuildFooter placement="page" />
    </div>
  );
}
