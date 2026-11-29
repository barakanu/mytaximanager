import Link from "next/link";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Role, TRIAL_DAYS, isFleetManager } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { readSignedInSession } from "@/lib/session";
import { placesFor } from "@/components/navigation/destinations";
import { placeTone } from "@/components/navigation/place-tone";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";
import { DayPreview } from "@/features/marketing/day-preview";
import { Faq } from "@/features/marketing/faq";
import { PlanTable } from "@/features/marketing/plan-table";
import { PublicShell } from "@/features/marketing/public-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing");
  return { title: t("metaTitle"), description: t("metaDescription") };
}

type Key = NamespaceKey<"marketing">;

/**
 * What each of the application's four places keeps, under the place's own
 * name and glyph: a visitor learns the way round the books before signing in.
 */
const PLACE_ITEMS: Readonly<Record<string, readonly { title: Key; body: Key }[]>> = {
  dailySection: [
    { title: "dayTakingsTitle", body: "dayTakingsBody" },
    { title: "dayOfflineTitle", body: "dayOfflineBody" },
  ],
  moneySection: [
    { title: "moneyCashTitle", body: "moneyCashBody" },
    { title: "moneyDebtsTitle", body: "moneyDebtsBody" },
    { title: "moneyReceiptsTitle", body: "moneyReceiptsBody" },
    { title: "moneyBooksTitle", body: "moneyBooksBody" },
  ],
  fleetSection: [
    { title: "fleetDriversTitle", body: "fleetDriversBody" },
    { title: "fleetPapersTitle", body: "fleetPapersBody" },
    { title: "fleetGarageTitle", body: "fleetGarageBody" },
  ],
  reportsSection: [
    { title: "reportsProfitTitle", body: "reportsProfitBody" },
    { title: "reportsPartnersTitle", body: "reportsPartnersBody" },
    { title: "reportsExportsTitle", body: "reportsExportsBody" },
  ],
};

const STEPS: readonly { title: Key; body: Key }[] = [
  { title: "step1Title", body: "step1Body" },
  { title: "step2Title", body: "step2Body" },
  { title: "step3Title", body: "step3Body" },
];

/** The questions this page answers, in the order a visitor asks them. */
const FAQ_ITEMS: readonly { q: NamespaceKey<"faq">; a: NamespaceKey<"faq"> }[] = [
  { q: "offlineQ", a: "offlineA" },
  { q: "phoneQ", a: "phoneA" },
  { q: "partnersQ", a: "partnersA" },
  { q: "payQ", a: "payA" },
  { q: "afterTrialQ", a: "afterTrialA" },
  { q: "dataQ", a: "dataA" },
];

/** A part of the page, set apart from the next by space rather than a band or a rule. */
const SECTION = "mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-12 md:px-8 md:py-16";

/**
 * The public front door: an evening of the books a visitor can record
 * themselves, what the four places of the application keep, how a fleet gets
 * going, what it costs, and the questions people ask before they start.
 *
 * The one bright button outside the evening is the trial's. The evening's
 * own follows the day screen's rule — the next motorcycle to record — so the
 * page shows the product as it behaves. A signed-in person goes straight to
 * their books.
 */
export default async function LandingPage() {
  const session = await readSignedInSession();
  if (session) redirect(isFleetManager(session.role) ? "/today" : "/dashboard");
  const t = await getTranslations("marketing");
  const nav = await getTranslations("nav");

  return (
    <PublicShell>
      <section className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-12 px-4 pt-10 pb-12 md:grid-cols-[minmax(0,1fr)_auto] md:gap-16 md:px-8 md:pt-16 md:pb-16">
        <div className="flex max-w-xl flex-col gap-5">
          <h1 className="display text-ink text-xl text-balance">{t("heroTitle")}</h1>
          <p className="text-ink-muted">{t("heroLead")}</p>
          <div className="mt-3 flex flex-col items-start gap-3">
            <Link
              href="/signup"
              className={buttonClass({ variant: "primary", size: "lg" })}
              data-testid="hero-signup"
            >
              {t("ctaStart", { days: TRIAL_DAYS })}
            </Link>
            <p className="text-ink-faint text-sm">{t("heroReassure")}</p>
          </div>
        </div>
        <DayPreview />
      </section>

      <section className={SECTION}>
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-lg font-semibold text-balance">{t("benefitsTitle")}</h2>
          <p className="text-ink-muted">{t("benefitsLead")}</p>
        </div>
        <div className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {placesFor(Role.MANAGER).map((place) => (
            <section key={place.titleKey} className="flex flex-col gap-4">
              <h3 className="text-ink flex items-center gap-2 text-base font-semibold">
                <Icon name={place.icon} size="1.25rem" className={placeTone(place.titleKey).ink} />
                {nav(place.titleKey)}
              </h3>
              <dl className="flex flex-col gap-4">
                {(PLACE_ITEMS[place.titleKey] ?? []).map((item) => (
                  <div key={item.title} className="flex flex-col gap-1">
                    <dt className="text-ink text-sm font-medium">{t(item.title)}</dt>
                    <dd className="text-ink-muted text-sm">{t(item.body)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </section>

      <section className={SECTION}>
        <h2 className="text-lg font-semibold">{t("stepsTitle")}</h2>
        <ol className="grid gap-8 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span className="text-ink-faint text-lg leading-6 font-semibold tabular-nums">
                {index + 1}
              </span>
              <div className="flex flex-col gap-1">
                <h3 className="text-ink text-base font-semibold">{t(step.title)}</h3>
                <p className="text-ink-muted text-sm">{t(step.body)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className={SECTION}>
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-lg font-semibold text-balance">{t("pricingHeading")}</h2>
          <p className="text-ink-muted">{t("pricingLead", { days: TRIAL_DAYS })}</p>
        </div>
        <div className="flex flex-col gap-3">
          <PlanTable />
          <p className="text-ink-muted text-sm">{t("planYearNote")}</p>
          <TextLink href="/pricing" standalone>
            {t("pricingMore")}
          </TextLink>
        </div>
      </section>

      <section className={SECTION}>
        <div className="grid gap-6 md:grid-cols-[1fr_2fr]">
          <div className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("trustTitle")}</h2>
            <p className="text-ink-muted">{t("trustLead")}</p>
          </div>
          <Faq values={{ days: TRIAL_DAYS }} items={FAQ_ITEMS} />
        </div>
      </section>

      <section className={SECTION}>
        <div className="flex max-w-2xl flex-col items-start gap-4">
          <h2 className="text-lg font-semibold text-balance">{t("finalTitle")}</h2>
          <p className="text-ink-muted">{t("finalLead", { days: TRIAL_DAYS })}</p>
          <Link href="/signup" className={buttonClass({ variant: "primary", size: "lg" })}>
            {t("ctaStart", { days: TRIAL_DAYS })}
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
