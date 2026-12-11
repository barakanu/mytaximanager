import { useTranslations } from "next-intl";
import { accountName } from "@/lib/names";

/**
 * Who wrote a record down.
 *
 * It takes the author row, not a name already flattened to a string: an
 * account that has since been erased keeps its row with an empty name, so a
 * truthiness test on the name renders nothing at all and the record silently
 * loses its author. The row says the difference between "nobody is recorded"
 * and "the person recorded has been erased", and only `accountName` knows what
 * to call the second.
 *
 * Rendered on the server like `LedgerLabel`: this is text that never changes
 * once the page is drawn. Being neither async nor a client component, it also
 * serves the entry screen, which is a client component.
 *
 * Spacing is the caller's: a shared component that takes arbitrary classes
 * stops being one place that decides anything.
 */
export function RecordedBy({ by }: { by: { readonly name: string } | null | undefined }) {
  const t = useTranslations();
  if (!by) return null;
  return (
    <p className="text-ink-faint text-sm">
      {t("record.recordedBy", { name: accountName(by.name, t) })}
    </p>
  );
}
