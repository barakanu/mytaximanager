import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import { Popover } from "@/components/ui/popover";
import { PopoverMenu } from "@/components/ui/popover-menu";

/**
 * Narrowing a list to one motorcycle.
 *
 * One control the width of its own words, dropping a list of links: the
 * filter lives in the URL, so a motorcycle's page can link straight to its
 * tasks or its notes and nothing here needs JavaScript. The tasks screen and
 * the logbook each drew this popover themselves; the caller now says only
 * where each line leads (`href`), since the logbook carries its other filters
 * along and the tasks screen does not, and what the widest line is called.
 *
 * A server component: the labels are translated where the page is rendered.
 */
export async function MotorcycleMenu({
  motorcycles,
  current,
  href,
  allLabel,
  label,
  testId,
}: {
  motorcycles: readonly { readonly id: string; readonly number: number }[];
  /** The motorcycle the list is narrowed to, when it is. */
  current: string | undefined;
  /** Where one motorcycle's line leads; `undefined` is the whole fleet. */
  href: (motorcycleId: string | undefined) => Route;
  /** The first line, which lifts the filter. */
  allLabel: string;
  /** Names the list for a reader. */
  label: string;
  testId?: string | undefined;
}) {
  const t = await getTranslations("motorcycle");
  const selected = motorcycles.find((motorcycle) => motorcycle.id === current);
  const options = [
    { id: undefined, label: allLabel },
    ...motorcycles.map((motorcycle) => ({
      id: motorcycle.id,
      label: t("label", { number: motorcycle.number }),
    })),
  ].map((option) => ({
    key: option.id ?? "all",
    href: href(option.id),
    label: option.label,
    current: option.id === current,
  }));

  return (
    <Popover
      icon="fleet"
      summary={selected ? t("label", { number: selected.number }) : allLabel}
      testId={testId}
    >
      <PopoverMenu label={label} options={options} />
    </Popover>
  );
}
