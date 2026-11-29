"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  amountsAgreeAtPeg,
  foreignToOperating,
  formatMoney,
  readMajorInput,
  toMajorString,
  type CurrencyTerms,
} from "@mtm/domain";
import { Notice } from "@/components/ui/page";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * What the peg says a foreign debit is worth in the books, live beside the
 * contribution form.
 *
 * A partner types the amount they sent and the amount that landed; without
 * the peg those two figures sit beside each other with nothing to hold them
 * together, and a slipped digit is only caught when the capital no longer
 * adds up. Here the form names the operating amount the peg implies, offers
 * to put it in the received field, and warns when what was typed disagrees.
 */

function readField(form: HTMLFormElement, name: string, currency: CurrencyTerms): number | null {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLInputElement) || field.value.trim() === "") return null;
  const reading = readMajorInput(field.value, currency);
  return reading.ok ? reading.minorUnits : null;
}

function writeField(form: HTMLFormElement, name: string, major: string): void {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLInputElement)) return;
  field.value = major;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

type PegState =
  { as: "idle" } | { as: "implied"; operating: number } | { as: "mismatch"; operating: number };

export function ContributionPegCheck({ foreignCurrency }: { foreignCurrency: CurrencyTerms }) {
  const t = useTranslations();
  const locale = useLocale();
  const { currency, fixedRate } = useFleetTerms();
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PegState>({ as: "idle" });

  useEffect(() => {
    if (!fixedRate) return;
    const form = root.current?.closest("form");
    if (!form) return;

    const refresh = () => {
      const foreign = readField(form, "foreignAmount", foreignCurrency);
      if (foreign === null || foreign === 0) {
        setState({ as: "idle" });
        return;
      }
      const operating = foreignToOperating(foreign, fixedRate);
      const received = readField(form, "amount", currency);
      setState(
        received !== null && !amountsAgreeAtPeg(foreign, received, fixedRate)
          ? { as: "mismatch", operating }
          : { as: "implied", operating },
      );
    };

    form.addEventListener("input", refresh);
    refresh();
    return () => form.removeEventListener("input", refresh);
  }, [fixedRate, foreignCurrency, currency]);

  if (!fixedRate || state.as === "idle") {
    return <div ref={root} className="hidden" aria-hidden />;
  }

  const amount = formatMoney(state.operating, currency, locale);
  const fill = () => {
    const form = root.current?.closest("form");
    if (!form) return;
    writeField(form, "amount", toMajorString(state.operating, currency));
  };

  return (
    <div ref={root} className="flex flex-col gap-2 sm:col-span-2">
      {state.as === "implied" ? (
        <Notice tone="info" testId="contribution-peg-implied">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{t("contribution.atPeg", { amount })}</span>
            <button
              type="button"
              className="text-ink underline-offset-2 hover:underline"
              data-testid="contribution-peg-fill"
              onClick={fill}
            >
              {t("contribution.usePegAmount", { amount })}
            </button>
          </span>
        </Notice>
      ) : (
        <Notice tone="warning" testId="contribution-peg-mismatch" role="status">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{t("contribution.pegMismatch", { amount })}</span>
            <button
              type="button"
              className="text-ink underline-offset-2 hover:underline"
              data-testid="contribution-peg-fill"
              onClick={fill}
            >
              {t("contribution.usePegAmount", { amount })}
            </button>
          </span>
        </Notice>
      )}
    </div>
  );
}
