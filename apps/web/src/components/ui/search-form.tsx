import { useId } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { MOST_SEARCH_CHARACTERS } from "@/lib/search-params";

/**
 * A GET search that the server runs, so a paged list cannot miss older matches.
 *
 * One row: the box says what it searches in its placeholder — a description, a
 * supplier, a transfer reference, a note — and the button beside it is the
 * glyph alone, named for whoever is read the page. A label above the box and a
 * hint below it made three lines of a phone for a control used once a week.
 *
 * No `"use client"`: a GET form holds no state and needs no script, so it is
 * drawn on the server beside whatever client controls the page carries.
 */
export function SearchForm({
  action,
  q,
  extra = {},
  className,
  placeholder,
}: {
  action: string;
  q: string;
  extra?: Readonly<Record<string, string | undefined>>;
  className?: string;
  /** What the box searches in, when it is not the journal's usual fields. */
  placeholder?: string;
}) {
  const t = useTranslations("common");
  const termId = useId();
  return (
    <form
      action={action}
      method="get"
      role="search"
      className={cn("flex w-full max-w-md gap-2", className)}
      data-testid="search"
    >
      {Object.entries(extra).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      <label className="sr-only" htmlFor={termId}>
        {t("search")}
      </label>
      <Input
        id={termId}
        type="search"
        name="q"
        defaultValue={q}
        placeholder={placeholder ?? t("searchHelp")}
        maxLength={MOST_SEARCH_CHARACTERS}
        enterKeyHint="search"
        // The placeholder is longer than a phone's box: it ends on an
        // ellipsis rather than in the middle of a letter.
        className="text-ellipsis"
      />
      <Button
        type="submit"
        variant="secondary"
        icon="search"
        aria-label={t("search")}
        className="shrink-0"
      />
    </form>
  );
}
