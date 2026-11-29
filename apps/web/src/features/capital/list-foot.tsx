import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui/button";
import { NEW_ROWS_ANCHOR } from "@/components/ui/load-more";
import { withHash } from "@/lib/routes";
import type { ShownList } from "./capital-lists";

/**
 * The foot of one of the capital's two lists: how many rows are on screen, the
 * way to the whole list — landing on the first row it adds — and the way back.
 */
export async function ListFoot<Row>({
  list,
  every,
  showAll,
  latest,
}: {
  list: ShownList<Row>;
  every: boolean;
  showAll: Route;
  latest: Route;
}) {
  if (list.rows.length === 0 || (!list.more && !every)) return null;
  const t = await getTranslations("common");
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
      <span className="text-ink-faint text-xs tabular-nums">
        {t("rowsShown", { count: list.rows.length })}
      </span>
      {!every && list.more ? (
        <ButtonLink href={withHash(showAll, NEW_ROWS_ANCHOR)} variant="ghost" size="sm">
          {t("showAll")}
        </ButtonLink>
      ) : null}
      {every ? (
        <ButtonLink href={latest} variant="ghost" size="sm">
          {t("backToLatest")}
        </ButtonLink>
      ) : null}
    </div>
  );
}
