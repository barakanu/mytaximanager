import type { Route } from "next";
import { Popover } from "@/components/ui/popover";
import { PopoverMenu } from "@/components/ui/popover-menu";

/**
 * Narrowing the activity journal to one account.
 *
 * Links, like the motorcycle menu: the filter lives in the URL, and a page
 * already carrying the scope keeps it when the person changes.
 */
export function ActivityPersonMenu({
  accounts,
  current,
  href,
  allLabel,
  label,
}: {
  accounts: readonly { readonly id: string; readonly name: string }[];
  current: string | undefined;
  href: (accountId: string | undefined) => Route;
  allLabel: string;
  label: string;
}) {
  const selected = accounts.find((account) => account.id === current);
  const options = [
    { id: undefined as string | undefined, label: allLabel },
    ...accounts.map((account) => ({ id: account.id, label: account.name })),
  ].map((option) => ({
    key: option.id ?? "all",
    href: href(option.id),
    label: option.label,
    current: option.id === current,
  }));

  return (
    <Popover icon="users" summary={selected?.name ?? allLabel} testId="activity-person-menu">
      <PopoverMenu label={label} options={options} />
    </Popover>
  );
}
