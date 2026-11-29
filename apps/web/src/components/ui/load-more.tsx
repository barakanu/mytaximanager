import type { Route } from "next";
import { useTranslations } from "next-intl";
import { ButtonLink } from "@/components/ui/button";
import { withHash } from "@/lib/routes";

/** The anchor a page puts before the first row a "load more" added. */
export const NEW_ROWS_ANCHOR = "new-rows";

/**
 * The foot of a paged list: how many rows are on screen, the way to the next
 * page, the way back to the latest.
 *
 * "Voir plus" navigated with the scroll held still and focus dropped on the
 * body: a reader who was read the page heard nothing, and one who scrolled
 * had no idea where the new rows began. The link now names the anchor the
 * page draws before the first new row (`NEW_ROWS_ANCHOR`), so the browser
 * lands there, and the count says what the list now holds.
 */
export function LoadMore({
  next,
  back,
  shown,
  testId = "load-more",
}: {
  /** The next page, with the anchor added here; null when the list is whole. */
  next: Route | null;
  /** The latest rows again; null when they are what is shown. */
  back: Route | null;
  shown: number;
  testId?: string;
}) {
  const t = useTranslations("common");
  if (!next && !back) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
      <span className="text-ink-faint text-xs tabular-nums">
        {t("rowsShown", { count: shown })}
      </span>
      {next ? (
        <ButtonLink
          href={withHash(next, NEW_ROWS_ANCHOR)}
          variant="ghost"
          size="sm"
          data-testid={testId}
        >
          {t("loadMore")}
        </ButtonLink>
      ) : null}
      {back ? (
        <ButtonLink href={back} variant="ghost" size="sm">
          {t("backToLatest")}
        </ButtonLink>
      ) : null}
    </div>
  );
}

/**
 * The anchor itself: drawn once, before the first row the last "load more"
 * added, so the browser scrolls there and a keyboard lands there.
 */
function NewRowsAnchor() {
  return <span id={NEW_ROWS_ANCHOR} tabIndex={-1} className="block scroll-mt-24 outline-none" />;
}

/**
 * The anchor as a list item, for a `RecordList`: a `ul` may hold nothing but
 * items, and the list's rule between rows is taken off this one so it draws
 * no line of its own.
 */
export function NewRowsItem() {
  return (
    <li className="border-b-0">
      <NewRowsAnchor />
    </li>
  );
}
