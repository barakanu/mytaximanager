import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Popover } from "@/components/ui/popover";

/**
 * The day the figures run to, chosen in a popover whose summary names it.
 *
 * A GET form: the chosen day ends up in the URL, where a partner can send it
 * to somebody else and be sure they see the same figures.
 */
export async function AsOfPicker({
  asOf,
  today,
  label,
}: {
  asOf: BusinessDay;
  today: BusinessDay;
  /** The day as the summary says it. */
  label: string;
}) {
  const t = await getTranslations("common");
  return (
    <Popover icon="calendar" summary={label} testId="as-of-menu">
      <form action="/profitability" method="get" className="flex flex-col gap-2 p-1">
        <label className="text-ink-faint flex flex-col gap-1 text-xs">
          {t("to")}
          <DateField name="asOf" defaultValue={asOf} today={today} />
        </label>
        <Button variant="secondary" type="submit" block>
          {t("apply")}
        </Button>
      </form>
    </Popover>
  );
}
