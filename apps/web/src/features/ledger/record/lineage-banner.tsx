import type { ReactNode } from "react";
import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import { originalHref } from "@/lib/live-lineage";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

/**
 * States a record's lineage, both ways: what this one corrects, and what
 * corrected it.
 *
 * The ledger already keeps `correctsId` / lineage; partners reading a cash
 * book need the same fact without opening history. No edit or delete of a
 * journal line is offered here — only links along the lineage. The record
 * this one replaced is voided, and its page would otherwise send the reader
 * straight back here, so that link asks for it as it was (`live-lineage.ts`).
 * The record that replaced this one is live, and its page opens as it is.
 *
 * A voided record that itself corrected an earlier one says both: what it
 * replaced, and what has since replaced it. Nothing is drawn for a record
 * with neither, so a page can hand its lineage over without checking first.
 */
export async function LineageBanner({
  correctsHref,
  correctsLabel,
  replacedByHref,
}: {
  /** The page of the record this one replaces. */
  correctsHref?: Route | null;
  correctsLabel?: ReactNode;
  /** The page of the live record that replaced this voided one. */
  replacedByHref?: Route | null;
}) {
  if (!correctsHref && !replacedByHref) return null;
  const t = await getTranslations("correction");

  return (
    <Notice tone="info" testId="lineage-banner" role="status">
      <span className="flex flex-col gap-1">
        {/* The successor first: it is the record that counts now. */}
        {replacedByHref ? (
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>{t("replacedBy")}</span>
            <TextLink href={replacedByHref} data-testid="lineage-successor">
              {t("seeSuccessor")}
            </TextLink>
          </span>
        ) : null}
        {correctsHref ? (
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>{t("correctsPrevious")}</span>
            <TextLink href={originalHref(correctsHref)} data-testid="lineage-previous">
              {correctsLabel ?? t("seePrevious")}
            </TextLink>
          </span>
        ) : null}
      </span>
    </Notice>
  );
}
