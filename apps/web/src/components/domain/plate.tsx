import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

/**
 * A motorcycle, by its number on a plate.
 *
 * The fleet knows its motorcycles by number — "la 3" — and a list of them was
 * a column of "Moto 1", "Moto 2", "Moto 3" to read down, the number last. The
 * plate puts the number first and makes it the thing the eye finds: the
 * number semibold on a small tag of the neutral wash, squarer than a pill
 * like the plate it is named after, and quiet enough that a column of them
 * leads the eye without shouting over the figures beside them. A reader's
 * software hears "Moto 3".
 */
export function Plate({
  number,
  size = "md",
  className,
}: {
  number: number;
  size?: "sm" | "md" | "lg";
  className?: string | undefined;
}) {
  const t = useTranslations("motorcycle");
  return (
    <span
      className={cn(
        "bg-fill-strong text-ink rounded-tag inline-flex shrink-0 items-center justify-center leading-none font-semibold tabular-nums",
        size === "sm" && "h-6 min-w-6 px-1 text-sm",
        size === "md" && "h-8 min-w-8 px-2 text-base",
        size === "lg" && "h-10 min-w-10 px-2 text-lg",
        className,
      )}
    >
      <span aria-hidden>{number}</span>
      <span className="sr-only">{t("label", { number })}</span>
    </span>
  );
}
