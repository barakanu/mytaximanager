"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { Money } from "@/components/domain/money";
import { TextLink } from "@/components/ui/text-link";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/day";
import { debtHref, withHash } from "@/lib/routes";
import { ReauthField } from "@/features/identity/reauth-field";

/** An advance the driver still owes, as the form lists it. */
export interface LeavingAdvance {
  readonly debtId: string;
  readonly kind?: "ADVANCE" | "ARREARS";
  readonly outstanding: number;
  readonly openedOn: BusinessDay;
}

type Choice = "KEEP" | "WRITE_OFF";

/**
 * What a driver leaving the fleet does to the advances they still owe,
 * proposed in the form that says they left: each one listed, to keep open or
 * to write off with the leaving, and a way to collect it now — on the
 * advance's own page, where the repayment is recorded like any other.
 *
 * Kept open by default: writing an advance off takes a receivable out of the
 * capital, and that is a choice the manager makes, not one the form makes for
 * them. What is chosen is sent with the form (`advanceId`, `advance.<id>`), and
 * written off in the same transaction as the leaving, with its reason — once
 * the password is typed again, which the field asks for as soon as one
 * advance is to be written off.
 */
export function LeavingAdvancesField({
  advances,
  errors,
  params,
  reauthConfirmed,
}: {
  advances: readonly LeavingAdvance[];
  errors: Record<string, string>;
  params?: Record<string, string | number> | undefined;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({});
  if (advances.length === 0) return null;

  const options: readonly { value: Choice; label: string }[] = [
    { value: "KEEP", label: t("debt.keepOpen") },
    { value: "WRITE_OFF", label: t("debt.writeOff") },
  ];

  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0 sm:col-span-2"
      data-testid="leaving-advances"
    >
      <legend className="text-ink-muted mb-1 text-sm font-medium">
        {t("driver.leavingAdvances", { count: advances.length })}
      </legend>
      <p className="text-ink-faint text-sm">{t("driver.leavingAdvancesHelp")}</p>
      {advances.map((advance) => {
        const choice = choices[advance.debtId] ?? "KEEP";
        return (
          <div
            key={advance.debtId}
            className="rounded-control bg-fill flex flex-col gap-2 p-3"
            data-testid={`leaving-advance-${advance.debtId}`}
          >
            <input type="hidden" name="advanceId" value={advance.debtId} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-ink text-sm font-medium">
                {t(advance.kind === "ARREARS" ? "debt.shortfallOf" : "debt.advanceOf", {
                  date: formatDay(format, advance.openedOn),
                })}
              </span>
              <span className="text-warning text-sm font-semibold tabular-nums">
                <Money amount={advance.outstanding} />
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {options.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    "rounded-control flex min-h-11 cursor-pointer items-center justify-center px-2",
                    "text-center text-sm font-medium transition-colors",
                    "has-[:focus-visible]:outline-accent-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
                    choice === option.value
                      ? option.value === "WRITE_OFF"
                        ? "bg-critical-soft text-critical"
                        : "bg-fill-strong text-ink"
                      : "text-ink-muted hover:bg-fill hover:text-ink",
                  )}
                >
                  <input
                    type="radio"
                    name={`advance.${advance.debtId}`}
                    value={option.value}
                    checked={choice === option.value}
                    onChange={() =>
                      setChoices((current) => ({ ...current, [advance.debtId]: option.value }))
                    }
                    className="sr-only"
                    data-testid={`advance-${option.value === "KEEP" ? "keep" : "write-off"}-${advance.debtId}`}
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <TextLink href={withHash(debtHref(advance.debtId), "collect")} className="text-sm">
              {t("debt.collectNow")}
            </TextLink>
          </div>
        );
      })}
      {Object.values(choices).includes("WRITE_OFF") ? (
        <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
      ) : null}
    </fieldset>
  );
}
