import Link from "next/link";
import type { Route } from "next";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { placesFor } from "@/components/navigation/destinations";

/**
 * A place's screens, as the title row of the one on screen — on a phone.
 *
 * The phone's bar holds the four places and nothing more; this row is how a
 * place's other screens are one tap away. The screen on screen is its title,
 * at the margin where every title stands; the place's other screens follow
 * it on the same line, a size smaller and in the quiet ink, in the
 * order the rail lists them. Said once: the title is not repeated over a row
 * of tabs that names it again. The row scrolls sideways when the place has
 * more screens than a phone is wide, and its far edge fades so that it says
 * so.
 *
 * Only where a place has more than one screen; on a desk the rail lists them
 * all and the page keeps its usual title (`PageHeader`).
 */
export function PlaceTitle({ href, title }: { href: Route; title: ReactNode }) {
  const t = useTranslations("nav");
  // Every role's places hold the same screens; only their order differs.
  const place = placesFor("MANAGER").find((candidate) =>
    candidate.items.some((item) => item.href === href),
  );
  const others = place?.items.filter((item) => item.href !== href) ?? [];
  if (!place || others.length === 0) return null;

  return (
    <div className="-mx-4 [scrollbar-width:none] overflow-x-auto [mask-image:linear-gradient(to_left,transparent,black_2rem)] md:hidden [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max items-baseline gap-x-4 px-4 pr-8">
        <h1 className="display text-ink text-xl whitespace-nowrap">{title}</h1>
        <nav aria-label={t(place.titleKey)}>
          <ul className="flex items-baseline gap-x-4">
            {others.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="text-ink-faint hover:text-ink inline-flex min-h-11 items-end pb-1 text-lg font-medium whitespace-nowrap transition-colors"
                >
                  {t(item.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
