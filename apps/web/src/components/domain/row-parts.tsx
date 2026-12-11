import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

/**
 * What the fleet's rows and the roster's rows share.
 *
 * `Mark` is the round leading cell a row is found by — a fleet number, a
 * driver's initial — drawn the same size as an icon would be, so a list of
 * motorcycles and a list of drivers line up the same way. `Joined` puts a
 * row's facts on one line with a separator between them, leaving out the
 * facts the record does not have rather than printing a dot beside a gap.
 *
 * The separator is a catalogue key (`common.separator`), not a character
 * typed here: a middle dot is a typographic habit of one language, and a
 * glyph written into a component is a hardcoded string like any other.
 * `joinParts` is the same rule for a string context — a row's `meta` line,
 * a title — where markup cannot be used.
 *
 * Both hold the separator to the fact before it with a no-break space, as the
 * catalogue's own messages do: a line that breaks there ends with the dot, and
 * the next one never opens with it — "· Fonds d’entretien" under "Caisse",
 * on a phone, read as a bullet of a list.
 */
export function Mark({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        // The number on a disc of the neutral wash: the same figure the day's
        // slip carries, so a motorcycle is recognised by the same mark everywhere.
        "bg-fill-strong text-ink flex size-9 items-center justify-center rounded-full text-base font-semibold tabular-nums",
        className,
      )}
    >
      {children}
    </span>
  );
}

type Part = ReactNode | null | undefined | false;

function present(parts: readonly Part[]): ReactNode[] {
  return parts.filter(
    (part): part is ReactNode =>
      part !== null && part !== undefined && part !== false && part !== "",
  );
}

/**
 * The separator as it stands between two facts: held to the one before it by
 * a no-break space, a breakable space after it. `separator` is
 * `t("common.separator")`.
 */
export function between(separator: string): string {
  return `\u00a0${separator} `;
}

/** The facts present, separated: the separator is decorative and hidden from a reader. */
export function Joined({ parts }: { parts: readonly Part[] }) {
  const t = useTranslations("common");
  const separator = t("separator");
  return (
    <>
      {present(parts).map((part, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden>{between(separator)}</span> : null}
          {part}
        </span>
      ))}
    </>
  );
}

/**
 * The facts present, as one string. `separator` is `t("common.separator")`,
 * translated by the caller, so this stays usable on the server and in a
 * client component alike.
 */
export function joinParts(
  separator: string,
  parts: readonly (string | null | undefined | false)[],
): string {
  return parts
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(between(separator));
}
