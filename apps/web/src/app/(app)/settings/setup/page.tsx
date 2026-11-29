import type { Metadata } from "next";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import { fleetSetupProgress } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { cn } from "@/lib/cn";
import { homeFor } from "@/lib/offline/home";
import { hrefWith } from "@/lib/routes";
import { DismissSetupForm } from "@/features/settings/dismiss-setup-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("setupTitle") };
}

interface Step {
  readonly key: string;
  readonly done: boolean;
  readonly title: string;
  readonly body: string;
  readonly href: Route;
}

/**
 * Getting a new fleet's books running, in two parts: the essentials an
 * evening of takings needs — the terms a day is measured against, a
 * motorcycle, the driver who rides it — and, apart, what makes the books
 * whole without blocking that evening: the papers, the history and balances
 * already running, the people who read the books, the reminders and the code
 * that opens the installed app, the address an invoice prints. Once the
 * essentials are done, the page says so first and leads to the day. Each step
 * leads to the screen that finishes it; progress is read from the books, not
 * ticked by hand.
 */
export default async function SetupPage() {
  const user = await requireUser();
  if (!isFleetManager(user.role)) redirect(homeFor(user.role));
  const t = await getTranslations("settings");
  const progress = await fleetSetupProgress(user.fleetId, user.id);

  const essentials: readonly Step[] = [
    {
      key: "operation",
      done: progress.operation,
      title: t("setupOperation"),
      body: t("setupOperationBody"),
      href: hrefWith("/settings/operation", { from: "setup" }),
    },
    {
      key: "motorcycle",
      done: progress.motorcycle,
      title: t("setupMotorcycle"),
      body: t("setupMotorcycleBody"),
      href: hrefWith("/fleet/new", { from: "setup" }),
    },
    {
      key: "driver",
      done: progress.driver,
      title: t("setupDriver"),
      body: t("setupDriverBody"),
      href: hrefWith("/drivers/new", { from: "setup" }),
    },
  ];
  const extras: readonly Step[] = [
    {
      key: "papers",
      done: progress.papers,
      title: t("setupPapers"),
      body: t("setupPapersBody"),
      href: "/fleet",
    },
    {
      key: "booksStart",
      done: progress.booksStart,
      title: t("setupBooksStart"),
      body: t("setupBooksStartBody"),
      href: hrefWith("/settings/operation", { from: "setup" }),
    },
    {
      key: "opening",
      done: progress.opening,
      title: t("setupOpening"),
      body: t("setupOpeningBody"),
      href: hrefWith("/debts/new", { from: "setup" }),
    },
    {
      key: "capital",
      done: progress.capital,
      title: t("setupCapital"),
      body: t("setupCapitalBody"),
      href: hrefWith("/capital/contributions/new", { from: "setup" }),
    },
    {
      key: "team",
      done: progress.team,
      title: t("setupTeam"),
      body: t("setupTeamBody"),
      href: "/settings/accounts/invite",
    },
    {
      key: "notifications",
      done: progress.notifications,
      title: t("setupNotifications"),
      body: t("setupNotificationsBody"),
      href: hrefWith("/settings/notifications", { from: "setup" }),
    },
    {
      key: "pin",
      done: progress.pin,
      title: t("setupPin"),
      body: t("setupPinBody"),
      href: "/settings/security",
    },
    {
      key: "billingAddress",
      done: progress.billingAddress,
      title: t("setupBillingAddress"),
      body: t("setupBillingAddressBody"),
      href: hrefWith("/settings/fleet", { from: "setup" }),
    },
  ];
  // The one bright button: the first essential still open, or — once they
  // are done — the way to the day, at the top.
  const lead = essentials.find((step) => !step.done)?.key ?? null;

  return (
    <Page width="narrow">
      <PageHeader
        title={t("setupTitle")}
        description={t("setupProgress", { done: progress.done, total: progress.total })}
      />

      {progress.complete ? (
        <section
          className="rounded-panel bg-positive-soft flex flex-col gap-3 p-4"
          data-testid="setup-ready"
        >
          <p className="text-positive flex items-center gap-2 text-base font-semibold">
            <Icon name="check" size="1.1rem" />
            {t("setupReadyTitle")}
          </p>
          <p className="text-ink text-sm">{t("setupReadyBody")}</p>
          <ButtonLink href="/today" variant="primary" className="self-start">
            {t("setupDone")}
          </ButtonLink>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("setupEssentials")}</h2>
        <StepList
          steps={essentials}
          lead={lead}
          label={t("setupEssentials")}
          doLabel={t("setupDo")}
          testId="fleet-setup"
        />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{t("setupExtras")}</h2>
          <p className="text-ink-muted text-sm">{t("setupExtrasLead")}</p>
        </div>
        <StepList
          steps={extras}
          lead={null}
          label={t("setupExtras")}
          doLabel={t("setupDo")}
          testId="fleet-setup-extras"
        />
      </section>

      {progress.complete ? null : <DismissSetupForm />}
    </Page>
  );
}

function StepList({
  steps,
  lead,
  label,
  doLabel,
  testId,
}: {
  steps: readonly Step[];
  lead: string | null;
  label: string;
  doLabel: string;
  testId: string;
}) {
  return (
    <RecordList label={label} testId={testId}>
      {steps.map((step) => (
        <li
          key={step.key}
          className="flex items-start gap-4 px-4 py-4"
          data-done={step.done}
          data-step={step.key}
        >
          <span
            aria-hidden
            className={cn(
              "inline-flex size-8 shrink-0 items-center justify-center rounded-full",
              step.done ? "bg-positive-soft text-positive" : "bg-fill text-ink-muted",
            )}
          >
            <Icon name={step.done ? "check" : "plus"} size="1rem" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span
              className={cn("text-base font-medium", step.done ? "text-ink-muted" : "text-ink")}
            >
              {step.title}
            </span>
            <span className="text-ink-muted text-sm">{step.body}</span>
            {step.done ? null : (
              <span className="mt-2">
                <ButtonLink
                  href={step.href}
                  size="sm"
                  variant={step.key === lead ? "primary" : "secondary"}
                >
                  {doLabel}
                </ButtonLink>
              </span>
            )}
          </span>
        </li>
      ))}
    </RecordList>
  );
}
