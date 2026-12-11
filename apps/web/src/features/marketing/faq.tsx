import { getTranslations } from "next-intl/server";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { Icon } from "@/components/ui/icon";

export type FaqKey = NamespaceKey<"faq">;

/**
 * Questions and their answers, each folded under its question: the reader
 * opens the one they came with. The words are the catalogue's.
 */
export async function Faq({
  items,
  values = {},
}: {
  items: readonly { readonly q: FaqKey; readonly a: FaqKey }[];
  values?: Record<string, string | number>;
}) {
  const t = await getTranslations("faq");
  return (
    <div className="rounded-panel bg-surface-1 shadow-panel divide-line flex flex-col divide-y">
      {items.map((item) => (
        <details key={item.q} className="group px-4 py-1 sm:px-6">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-medium">
            {t(item.q, values)}
            <Icon
              name="plus"
              size="1.1em"
              className="text-ink-faint shrink-0 transition-transform group-open:rotate-45"
            />
          </summary>
          <p className="text-ink-muted pb-4 text-sm leading-relaxed">{t(item.a, values)}</p>
        </details>
      ))}
    </div>
  );
}
