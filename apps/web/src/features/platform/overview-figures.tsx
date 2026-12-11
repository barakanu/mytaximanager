import { getFormatter, getTranslations } from "next-intl/server";
import type { PlatformActivation, PlatformOverview } from "@mtm/services";
import { Icon } from "@/components/ui/icon";
import { Stat } from "@/components/ui/stat";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";

/**
 * The console's figures, said once each.
 *
 * What came in this month leads, the platform's one sum, with the last
 * time any fleet wrote under it: a platform nobody writes to is the first
 * thing an operator wants to know. Then where the fleets stand, as the rows
 * of a sum, each the list it counts; then how far they got, as the three
 * steps they take in order — opened, set going, paid. Ten tiles of the same
 * size said "3 fleets" and "3 fleets opened", "2 on trial" and "2 trials
 * open", and "1 paying" beside "0 have paid", which was a fleet active
 * without a payment read as a contradiction.
 */
export async function OverviewFigures({
  overview,
  activation,
  collected,
}: {
  overview: PlatformOverview;
  activation: PlatformActivation;
  /** What was confirmed this month, formatted, per currency. */
  collected: string;
}) {
  const t = await getTranslations("admin");
  const format = await getFormatter();
  const steps = [
    { key: "opened", label: t("activationOpened"), value: activation.opened },
    { key: "setup", label: t("activationSetup"), value: activation.setupComplete },
    { key: "paid", label: t("activationPaid"), value: activation.paidOnce },
  ] as const;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
      <Stat
        emphasis
        label={t("tileCollected")}
        value={collected}
        hint={
          activation.lastEntryAt
            ? t("lastWriteAt", {
                at: format.dateTime(activation.lastEntryAt, "instantShortWithTime"),
              })
            : t("lastWriteNone")
        }
        data-testid="tile-collected"
      />

      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t("fleetsStanding")}</h2>
          <Tally head={{ label: t("fleetsStanding"), amount: null }} caption={t("fleetsStanding")}>
            <TallyBody>
              <TallyRow
                label={t("tileTrial")}
                href="/admin/fleets?state=trial"
                amount={overview.onTrial}
                testId="tile-trial"
              />
              <TallyRow
                label={t("tilePaying")}
                href="/admin/fleets?state=paying"
                amount={overview.paying}
                testId="tile-paying"
              />
              <TallyRow
                label={t("tileClosed")}
                href="/admin/fleets?state=closed"
                amount={overview.closed}
                tone={overview.closed > 0 ? "warning" : "default"}
                testId="tile-closed"
              />
            </TallyBody>
            <TallyTotal
              label={t("tileFleets")}
              href="/admin/fleets"
              amount={overview.fleets}
              testId="tile-fleets"
            />
          </Tally>
        </section>

        <section className="flex flex-col gap-3" data-testid="activation">
          <h2 className="text-lg font-semibold">{t("activationTitle")}</h2>
          <p className="text-ink-muted text-sm">{t("activationLead")}</p>
          {/* A sequence, so drawn as one: each step out of the one before. */}
          <ol className="flex items-stretch gap-6">
            {steps.map((step, index) => (
              <li key={step.key} className="relative flex min-w-0 flex-1">
                {/* In the gap before it, so the three steps share the width. */}
                {index > 0 ? (
                  <Icon
                    name="chevronRight"
                    size="1rem"
                    className="text-ink-faint absolute top-1/2 -left-5 -translate-y-1/2"
                  />
                ) : null}
                <span
                  className="bg-surface-1 rounded-panel flex min-w-0 flex-1 flex-col justify-between gap-1 p-4"
                  data-testid={`activation-${step.key}`}
                >
                  <span className="text-ink-muted text-sm">{step.label}</span>
                  <span className="text-ink text-xl font-semibold tabular-nums">{step.value}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
