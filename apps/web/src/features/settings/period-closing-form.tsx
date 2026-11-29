"use client";

import { useEffect, useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { businessDayOrNull, type Account, type BusinessDay } from "@mtm/domain";
import { closeBooks } from "@/app/actions/operation";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { Checkbox, FormGrid, Input, LabelledField } from "@/components/ui/field";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { queueViewOf } from "@/lib/offline/queue-view";
import { useDeviceQueue } from "@/lib/offline/use-device-queue";
import { ReauthField } from "@/features/identity/reauth-field";
import { dayHref, newCashCountHref } from "@/lib/routes";
import { formatDay } from "@/lib/day";
import { fieldMessage } from "@/lib/messages";
import { insetClass } from "@/components/ui/inset";
import { cn } from "@/lib/cn";
import { reportFormatter } from "@/lib/report-format";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * Closing the books through a day.
 *
 * Final: nothing reopens a closed period. So before the confirmation, the form
 * shows what is about to be frozen for the date picked — the working days in
 * the period still missing takings, the balances as of that day — and warns
 * when entries typed on this phone have not gone up yet, since they would post
 * after the closing. Then an acknowledgement and the password, both checked by
 * the server too. The date is bounded to what the server will accept: after
 * the current closing, and no later than yesterday.
 */

interface Preview {
  readonly from: BusinessDay;
  readonly incompleteDayCount: number;
  readonly incompleteDays: readonly { readonly day: BusinessDay }[];
  readonly balances: { readonly cash: number; readonly maintenanceFund: number };
  readonly uncountedAccounts: readonly Account[];
}

type PreviewState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly through: BusinessDay; readonly preview: Preview }
  | { readonly status: "unavailable" };

export function PeriodClosingForm({
  today,
  earliest,
  latest,
  reauthConfirmed,
  ownerId,
}: {
  /** The fleet's today, which the date field is always told. */
  today: BusinessDay;
  /** The first day still open: the day after the current closing. */
  earliest: BusinessDay;
  /** Yesterday: a day still being written is not closed. */
  latest: BusinessDay;
  reauthConfirmed: boolean;
  /** Whose entries on this device count as waiting. */
  ownerId: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  // What was typed, a string until it parses; the bounds it is held to are days.
  const [through, setThrough] = useState<string>(latest);
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const pendingOnDevice = usePendingOnDevice(ownerId);

  useEffect(() => {
    const day = businessDayOrNull(through);
    if (!day || day < earliest || day > latest) {
      setPreview({ status: "unavailable" });
      return;
    }
    const controller = new AbortController();
    setPreview({ status: "loading" });
    fetch(`/api/closing/preview?through=${encodeURIComponent(day)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as Preview;
        setPreview({ status: "ready", through: day, preview: body });
      })
      .catch(() => {
        // A newer date replaced this request; its own answer is on the way.
        if (controller.signal.aborted) return;
        setPreview({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [through, earliest, latest]);

  return (
    <RecordForm
      action={closeBooks}
      submitLabel={t("closing.submit")}
      submitIcon="check"
      successLabel={t("closing.done")}
      variant="danger"
      testId="period-closing"
    >
      {(errors, params) => (
        <div className="flex flex-col gap-4">
          <FormGrid>
            <LabelledField
              label={t("closing.through")}
              error={fieldMessage(t, errors, "through", params, locale)}
              render={(control) => (
                <DateField
                  {...control}
                  today={today}
                  min={earliest}
                  max={latest}
                  name="through"
                  value={through}
                  onChange={(event) => setThrough(event.target.value)}
                  required
                  data-testid="closing-through"
                />
              )}
            />
            <LabelledField
              label={t("common.optional", { label: t("field.note") })}
              render={(control) => (
                <Input {...control} name="note" maxLength={2000} data-testid="closing-note" />
              )}
            />
          </FormGrid>

          <ClosingPreview state={preview} pendingOnDevice={pendingOnDevice} />

          <Checkbox
            name="acknowledged"
            required
            label={t("closing.confirm")}
            // A refusal, not a hint: the box is marked invalid and the
            // sentence announced, the way every other refused field is.
            error={fieldMessage(t, errors, "acknowledged")}
            data-testid="closing-confirm"
          />
          <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
        </div>
      )}
    </RecordForm>
  );
}

function ClosingPreview({
  state,
  pendingOnDevice,
}: {
  state: PreviewState;
  pendingOnDevice: number;
}) {
  const t = useTranslations("closing");
  const root = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const { currency } = useFleetTerms();
  const money = reportFormatter({
    locale,
    currency,
    format,
    t: root,
  });

  return (
    <section
      aria-live="polite"
      className={cn(insetClass(), "flex flex-col gap-3 text-sm")}
      data-testid="closing-preview"
    >
      <h3 className="text-ink-muted font-medium">{t("previewTitle")}</h3>

      {pendingOnDevice > 0 ? (
        <Notice tone="warning">
          <span data-testid="closing-pending">
            {t("pendingOnDevice", { count: pendingOnDevice })}
          </span>
        </Notice>
      ) : null}

      {state.status === "loading" ? (
        <p className="text-ink-faint">{t("previewLoading")}</p>
      ) : state.status === "unavailable" ? (
        <p className="text-ink-faint">{t("previewUnavailable")}</p>
      ) : (
        <>
          {state.preview.incompleteDayCount > 0 ? (
            <Notice tone="warning">
              <span data-testid="closing-missing-days">
                {/* How many, and since when: which ones is the row of links
                    under the notice, each leading to its day. Listed in the
                    sentence as well they were read twice, and a month's
                    short name closed the sentence on two full stops. */}
                {t("missingDaysWarning", {
                  count: state.preview.incompleteDayCount,
                  from: formatDay(format, state.preview.from, "dayLong"),
                })}
              </span>
            </Notice>
          ) : (
            <p className="text-ink-faint">
              {t("noMissingDays", {
                from: formatDay(format, state.preview.from, "dayLong"),
              })}
            </p>
          )}
          {state.preview.incompleteDayCount > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {state.preview.incompleteDays.map((entry) => (
                <li key={entry.day}>
                  <TextLink href={dayHref(entry.day)} className="text-sm">
                    {formatDay(format, entry.day, "dayShort")}
                  </TextLink>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-ink-muted" data-testid="closing-balances">
            {t("balancesAt", {
              date: formatDay(format, state.through, "dayLong"),
              cash: money.exact(state.preview.balances.cash),
              fund: money.exact(state.preview.balances.maintenanceFund),
            })}
          </p>
          {state.preview.uncountedAccounts.length > 0 ? (
            <>
              <Notice tone="warning">
                <span data-testid="closing-uncounted">
                  {t("uncountedWarning", {
                    count: state.preview.uncountedAccounts.length,
                    date: formatDay(format, state.through, "dayLong"),
                  })}
                </span>
              </Notice>
              <ul className="flex flex-wrap gap-2">
                {state.preview.uncountedAccounts.map((account) => (
                  <li key={account}>
                    <TextLink
                      href={newCashCountHref(state.through, account)}
                      className="text-sm"
                      data-testid={`closing-count-${account}`}
                    >
                      {root("cashbook.countThisAccount", { account })}
                    </TextLink>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-ink-faint" data-testid="closing-counted">
              {t("allCounted", { date: formatDay(format, state.through, "dayLong") })}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Entries and photographs this account has queued on this device and not yet
 * sent: the sync badge's own count, less what was refused. Refused items are
 * waiting on the manager, not on the network; they would not reach the books
 * by closing later either, so they are not counted as about to arrive.
 */
function usePendingOnDevice(ownerId: string): number {
  return queueViewOf(useDeviceQueue(), ownerId).pendingItems.length;
}
