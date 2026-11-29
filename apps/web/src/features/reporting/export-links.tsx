import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { Dataset } from "@mtm/services";
import { Popover } from "@/components/ui/popover";
import { PopoverMenu } from "@/components/ui/popover-menu";
import { EXPORT_LABEL_KEYS } from "@/features/reporting/export-labels";

/**
 * Downloading the figures a screen shows.
 *
 * Plain anchors with `download`: the browser saves the file, nothing is held in
 * memory, and a phone on a poor connection can retry it the way it retries any
 * other download.
 *
 * The cash book offers every dataset. A screen built on one dataset offers that
 * one beside its title, so a quarter's expenses are taken from the expenses
 * screen, for the period chosen there, rather than from a screen the reader
 * did not open.
 *
 * Only the link is translated. The file is a machine format: English column
 * names and raw enum codes, the same whoever downloads it, so a spreadsheet
 * built on last year's export still reads this year's.
 *
 * Without a period the route answers for the whole history of the books — cut
 * at the most recent year for the journal, takings and expenses, which grow
 * with every working day and are always asked for with the period on screen.
 */

const EVERY_DATASET = Object.keys(EXPORT_LABEL_KEYS) as Dataset[];

interface ExportRange {
  from?: BusinessDay | undefined;
  to?: BusinessDay | undefined;
  datasets?: readonly Dataset[];
  /** Filters the screen applies to its list, carried into the file. */
  filters?: Readonly<Record<string, string>>;
}

/** The route each file is taken from, for the period and filters on screen. */
function exportHref(dataset: Dataset, { from, to, filters = {} }: ExportRange): string {
  const range = new URLSearchParams();
  if (from) range.set("from", from);
  if (to) range.set("to", to);
  for (const [key, value] of Object.entries(filters)) range.set(key, value);
  const query = range.size > 0 ? `?${range.toString()}` : "";
  return `/api/export/${dataset}${query}`;
}

/**
 * The files, behind one word in a page header.
 *
 * Eight chips between a title and its figures were the widest thing on the
 * cash book, and two of them took a second row of a phone on the debts screen,
 * for something done a few times a year. One control, the width of "Exporter",
 * drops the list (`PopoverMenu`); each file is a row a thumb can hit. Every
 * screen that exports — the cash book, the capital, the debts, the
 * performance, the expenses — offers its files this one way.
 */
export async function ExportMenu({
  from,
  to,
  datasets = EVERY_DATASET,
  filters = {},
}: ExportRange): Promise<React.ReactElement> {
  const t = await getTranslations();

  return (
    // The glyph alone on a phone: an export is rare there, and its label was a
    // button's width on the row the period shares.
    <Popover
      icon="download"
      summary={<span className="max-sm:sr-only">{t("common.exportMenu")}</span>}
      align="end"
      testId="export-menu"
    >
      <p className="text-ink-faint px-3 pt-1 pb-2 text-xs">{t("common.exportHelp")}</p>
      <PopoverMenu
        label={t("common.export")}
        options={datasets.map((dataset) => ({
          key: dataset,
          href: exportHref(dataset, { from, to, filters }),
          download: true,
          label: t(EXPORT_LABEL_KEYS[dataset]),
          icon: "download",
          testId: `export-${dataset}`,
        }))}
      />
    </Popover>
  );
}
