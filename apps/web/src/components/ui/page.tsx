import { forwardRef, type ReactNode } from "react";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { HelpTip } from "@/components/ui/help-tip";
import { TextLink } from "@/components/ui/text-link";
import { PlaceTitle } from "@/components/navigation/place-title";
import { SOFT_SURFACE, toneIcon, type ClaimTone } from "@/components/ui/tones";

/**
 * The frame every screen sits in.
 *
 * Widths are named after what they hold rather than given per page: the entry
 * screen is a column of cards a thumb walks down, a report is a grid. Setting
 * `max-w-4xl` in eleven files is how eleven screens end up almost, but not
 * quite, aligned. Centred, so a narrow screen on a wide desk does not sit
 * against the rail with a void to its right.
 */
export function Page({
  width = "wide",
  children,
  className,
}: {
  width?: "narrow" | "medium" | "wide";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-8 md:gap-10",
        width === "narrow" && "max-w-2xl",
        width === "medium" && "max-w-4xl",
        width === "wide" && "max-w-6xl",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A screen's title, its one-sentence explanation, and the controls that change
 * what it answers for.
 *
 * The title is the largest text on the screen and the description under it
 * is one short line: what the page is, not how its figures are computed. That
 * belongs beside the figure, behind a `HelpTip`. The primary action sits
 * opposite the title, where a thumb finds it without scrolling.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  printLine,
  actions,
  controls,
  back,
  place,
}: {
  /**
   * Above the title, small: what kind of thing the title names. A record's
   * page is titled with its subject — "Moto 3", a partner's name — and the
   * eyebrow says whether that is a day's takings, a sale or a payout.
   */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /**
   * Printed under the title and never shown on screen: what the controls
   * say that paper cannot. The period lives in the picker's summary, and
   * `@media print` hides every `summary`, so a statement printed without this
   * line did not say which month it was.
   */
  printLine?: ReactNode;
  /** Sits opposite the title. An export, a "new" button. */
  actions?: ReactNode;
  /** Below the title, full width. The period menu lives here. */
  controls?: ReactNode;
  /**
   * The screen this one was opened from, as a link above the title: where it
   * leads, and the name of that place, which the link words as "back to …".
   * One sentence for every page; the pages used to spell it sixteen times, in
   * three prop shapes, and the settings pages left the "back" out.
   */
  back?: { readonly href: Route; readonly screen: string; readonly testId?: string };
  /**
   * The screen's own address, when it is one of its place's screens: on a
   * phone its title is then the place's title row (`PlaceTitle`), with the
   * place's other screens beside it.
   */
  place?: Route;
}) {
  const t = useTranslations();
  return (
    <header className="flex flex-col gap-4">
      {back ? (
        <TextLink
          href={back.href}
          tone="quiet"
          standalone
          className="text-ink-muted -mb-2 gap-1 no-underline"
          data-testid={back.testId}
        >
          <Icon name="chevronLeft" size="1.1em" />
          {t("record.backTo", { screen: back.screen })}
        </TextLink>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        {/* Sized by its words, not by a zero basis: with a zero basis the
            title shrank to nothing under two actions on a phone — "Dé" beside
            a "New expense" button — where it should send them to the next
            line. The title takes the room its line has left, so actions that
            share its line sit opposite it; sent to a line of their own they
            start at the left margin, with the title above them and the
            controls below. Held to the right there, a phone's page ran left,
            right, left down its first three rows. A place's title row takes
            the whole line on a phone: it scrolls, and nothing may sit beside
            it. */}
        <div className={cn("min-w-0 flex-1", place ? "basis-full md:basis-auto" : "basis-auto")}>
          {/* Sentence case, in the quiet ink: what kind of thing follows is a
              caption, not a heading, and capitals spaced out are read last
              in the sun. */}
          {eyebrow ? <p className="text-ink-faint mb-1 text-sm">{eyebrow}</p> : null}
          {place ? <PlaceTitle href={place} title={title} /> : null}
          {/* The title, at the size of a title and nothing larger: the one
              figure a screen exists for is the largest thing on it. */}
          <h1
            className={cn(
              "display text-ink text-xl text-balance [overflow-wrap:anywhere]",
              place && "max-md:hidden",
            )}
          >
            {title}
          </h1>
          {description ? (
            <p className="text-ink-muted mt-2 max-w-prose text-base">{description}</p>
          ) : null}
          {printLine ? (
            <p className="text-ink-muted hidden text-sm print:block">{printLine}</p>
          ) : null}
        </div>
        {/* On a phone the controls come first on the line under the title, and
            the actions follow on a row of their own when the place title took
            the first — three actions beside a period picker used to stack so
            the copy button sat under its own row and could not be tapped. On a
            desk the actions sit opposite the title and the controls take a
            line under both. */}
        {controls ? (
          <div
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-2 md:order-last md:basis-full",
              place && "max-md:order-2 max-md:basis-full",
            )}
          >
            {controls}
          </div>
        ) : null}
        {/* Never wider than the line: unshrinking, a past day's navigator,
            its way back to today and the copy row ran past a phone's edge
            on one line instead of wrapping. */}
        {actions ? (
          <div
            className={cn(
              "relative z-[1] flex max-w-full shrink-0 flex-wrap items-center gap-2",
              place && "max-md:order-3 max-md:basis-full",
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}

/**
 * A section of a screen: a heading and, opposite it, the one thing that acts
 * on the section — a "see all", a filter, a count.
 *
 * Sections replace a card around every list: a list inside a card inside a
 * page is three frames for one thing, and on a phone every frame costs width.
 */
export function SectionHeader({
  title,
  description,
  help,
  action,
  level = 2,
  className,
}: {
  title: ReactNode;
  /** One short line under the title. How the figures are computed goes in `help`. */
  description?: ReactNode;
  /** An explanation folded behind an "i" beside the title, as a `Stat` folds its own. */
  help?: ReactNode;
  action?: ReactNode;
  level?: 2 | 3;
  className?: string;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-4 gap-y-1", className)}>
      <div className="min-w-0">
        {/* The help control after the heading, never inside it; the heading
            is drawn inline so the two are one line of text (see `HelpTip`). */}
        <div className="text-balance">
          <Heading
            className={cn("text-ink inline font-semibold", level === 2 ? "text-lg" : "text-base")}
          >
            {title}
          </Heading>
          {help ? <HelpTip>{help}</HelpTip> : null}
        </div>
        {description ? (
          <p className="text-ink-faint mt-1 max-w-prose text-sm">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/**
 * A list with nothing in it.
 *
 * Says what would be here and, where nothing else on the screen does, offers
 * the action that puts something here. "Rien à afficher" on its own tells a
 * reader they have arrived somewhere useless rather than somewhere empty.
 */
export function EmptyState({
  title,
  description,
  action,
  compact = false,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  /**
   * What puts something here, when nothing else on the screen offers it. A
   * page whose header carries the action, or a section whose heading does,
   * passes none: the same button a second time, under the sentence, is the
   * screen saying one thing twice.
   */
  action?: ReactNode;
  /**
   * One quiet line, for a list inside a card or a fold, where the card's own
   * heading already says what the list is and a rule would be one frame too many.
   */
  compact?: boolean;
  className?: string;
}) {
  // Words, set from the left with the rest of the page, in the quiet ink. It
  // used to be a dashed box with an icon, centred — the one shape on the page
  // that was drawn for its emptiness rather than for what would be there.
  return (
    <div className={cn("flex flex-col items-start gap-1", !compact && "py-2", className)}>
      <p className={cn("text-sm", compact ? "text-ink-faint" : "text-ink-muted font-medium")}>
        {title}
      </p>
      {description ? <p className="text-ink-faint max-w-prose text-sm">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * A short standing message: a warning about the day being edited, a
 * reassurance that everything is recorded.
 *
 * A `div`, not a `p`: callers put spans, links and wrapped copy inside, and a
 * paragraph may not hold that. `tabIndex={-1}` lets a form move focus here when
 * a refusal has no invalid field to land on.
 */
export const Notice = forwardRef<
  HTMLDivElement,
  {
    tone?: ClaimTone;
    children: ReactNode;
    className?: string;
    role?: "status" | "alert";
    /** Lets a test find the one notice a screen shows for a given state. */
    testId?: string;
    tabIndex?: number;
  }
>(function Notice({ tone = "info", children, className, role, testId, tabIndex }, ref) {
  return (
    <div
      ref={ref}
      role={role}
      tabIndex={tabIndex}
      data-testid={testId}
      className={cn(
        "rounded-control flex items-start gap-3 px-4 py-3 text-sm outline-none",
        SOFT_SURFACE[tone],
        className,
      )}
    >
      <Icon name={toneIcon(tone)} size="1.25rem" className="shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
});
