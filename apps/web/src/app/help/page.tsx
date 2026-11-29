import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { TRIAL_DAYS, isFleetManager } from "@mtm/domain";
import { buttonClass } from "@/components/ui/button";
import { FeedbackForm } from "@/features/support/feedback-form";
import { supportContact } from "@/lib/platform-contact";
import { readCurrentUser } from "@/lib/session";
import { Faq } from "@/features/marketing/faq";
import { PublicShell } from "@/features/marketing/public-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing");
  return { title: t("helpTitle") };
}

const GROUPS: readonly {
  title: "helpStart" | "helpDaily" | "helpPartners" | "helpBilling" | "helpSecurity";
  items: readonly { q: NamespaceKey<"faq">; a: NamespaceKey<"faq"> }[];
}[] = [
  {
    title: "helpStart",
    items: [
      { q: "startQ", a: "startA" },
      { q: "phoneQ", a: "phoneA" },
      { q: "installQ", a: "installA" },
      { q: "importQ", a: "importA" },
    ],
  },
  {
    title: "helpDaily",
    items: [
      { q: "dailyQ", a: "dailyA" },
      { q: "shortDayQ", a: "shortDayA" },
      { q: "offlineQ", a: "offlineA" },
      { q: "mistakeQ", a: "mistakeA" },
      { q: "advanceQ", a: "advanceA" },
    ],
  },
  {
    title: "helpPartners",
    items: [
      { q: "partnersQ", a: "partnersA" },
      { q: "inviteQ", a: "inviteA" },
      { q: "severalFleetsQ", a: "severalFleetsA" },
    ],
  },
  {
    title: "helpBilling",
    items: [
      { q: "afterTrialQ", a: "afterTrialA" },
      { q: "payQ", a: "payA" },
      { q: "renewQ", a: "renewA" },
      { q: "sizeChangeQ", a: "sizeChangeA" },
      { q: "receiptQ", a: "receiptA" },
      { q: "stopQ", a: "stopA" },
    ],
  },
  {
    title: "helpSecurity",
    items: [
      { q: "forgotQ", a: "forgotA" },
      { q: "secondFactorQ", a: "secondFactorA" },
      { q: "passkeyQ", a: "passkeyA" },
      { q: "totpQ", a: "totpA" },
      { q: "dataQ", a: "dataA" },
      { q: "exportQ", a: "exportA" },
    ],
  },
];

/** The questions people ask, grouped by the moment they ask them, and how to reach a person. */
export default async function HelpPage() {
  const t = await getTranslations("marketing");
  const feedback = await getTranslations("feedback");
  const support = await supportContact();
  const user = await readCurrentUser();
  const mayWrite = user !== null && isFleetManager(user.role);
  return (
    <PublicShell>
      <section className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-4 py-12 md:px-8 md:py-16">
        <div className="flex flex-col gap-3">
          <h1 className="display text-ink text-xl text-balance">{t("helpTitle")}</h1>
          <p className="text-ink-muted">{t("helpLead")}</p>
        </div>
        {GROUPS.map((group) => (
          <section key={group.title} className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{t(group.title)}</h2>
            <Faq items={group.items} values={{ days: TRIAL_DAYS }} />
          </section>
        ))}
        {mayWrite ? (
          <section className="flex flex-col gap-3" data-testid="help-feedback">
            <h2 className="text-lg font-semibold">{feedback("title")}</h2>
            <p className="text-ink-muted text-sm">{feedback("lead")}</p>
            <FeedbackForm />
          </section>
        ) : null}
        <section
          className="rounded-panel bg-surface-1 shadow-panel flex flex-col gap-4 p-6"
          data-testid="contact"
        >
          <h2 className="text-lg font-semibold">{t("contactTitle")}</h2>
          <p className="text-ink-muted">{t("contactLead")}</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {support.whatsappHref ? (
              <a href={support.whatsappHref} className={buttonClass({ variant: "primary" })}>
                {t("whatsappUs")}
              </a>
            ) : null}
            {support.email ? (
              <a href={`mailto:${support.email}`} className={buttonClass({ variant: "secondary" })}>
                {support.email}
              </a>
            ) : null}
          </div>
          {!support.email && !support.whatsappHref ? (
            <p className="text-ink-faint text-sm">{t("contactFromApp")}</p>
          ) : null}
        </section>
      </section>
    </PublicShell>
  );
}
