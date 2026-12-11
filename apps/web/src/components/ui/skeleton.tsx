import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";

/**
 * Pulse placeholders for Suspense islands and route transitions.
 *
 * Prefer these over a blank gap while a report section is still assembling —
 * the reader should see the page shape, not a sudden jump when the data lands.
 *
 * The pulses are drawn for the eye only. Each placeholder is also a polite
 * status that says, in words, that something is loading: a section a sighted
 * reader sees pulsing used to be, to a screen reader, nothing at all — the page
 * seemed to end where the figures had not yet arrived.
 *
 * Every shape below is built from `Bone`, one pulse with one radius, so a
 * skeleton's bones cannot drift from the corners the page draws. The title
 * bone is the height of the display `h1` it stands for: a 28 px bone under a
 * 34 px title moved every page by six pixels when the title landed.
 *
 * No `"use client"`: `useTranslations` works in a Server Component, so a
 * fallback costs no hydration. Every skeleton lives in this one module — the
 * list and form shapes used to sit in a second file with a second wrapper
 * and their own copy of the title bone.
 */

/**
 * The polite status every skeleton sits in: the pulses for the eye, one
 * sentence for a reader. The one wrapper — route skeletons, island fallbacks
 * and a route's own `loading.tsx` all use it.
 */
export function Loading({ className, children }: { className?: string; children: ReactNode }) {
  const t = useTranslations("common");
  return (
    <div role="status" className={className}>
      <span className="sr-only">{t("loading")}</span>
      {children}
    </div>
  );
}

/** One pulse: a line of text, a control, a panel. */
export function Bone({
  className,
  shape = "text",
}: {
  className?: string;
  /** `text` for a line, `control` for a field or a button, `panel` for a card, `round` for a mark. */
  shape?: "text" | "control" | "panel" | "round";
}) {
  return (
    <div
      className={cn(
        "bg-surface-2 animate-pulse",
        shape === "text" && "rounded-tag h-3",
        shape === "control" && "rounded-control h-11",
        shape === "panel" && "rounded-panel",
        shape === "round" && "rounded-full",
        className,
      )}
    />
  );
}

/** The page title as it will be drawn: a title's line, on a phone and a desk alike. */
function TitleBone({ className }: { className?: string }) {
  return <Bone className={cn("rounded-control h-9 w-40", className)} />;
}

/**
 * The widths `Page` names, so a skeleton stands where its page will: a
 * skeleton narrower or wider than the page, or not centred like it, moved the
 * whole screen sideways when the page arrived.
 */
const PAGE_WIDTH = {
  narrow: "max-w-2xl",
  medium: "max-w-4xl",
  wide: "max-w-6xl",
} as const;

type PageWidth = keyof typeof PAGE_WIDTH;

export function PanelSkeleton({ className, rows = 4 }: { className?: string; rows?: number }) {
  return (
    <Loading className={cn("bg-surface-1 rounded-panel p-4", className)}>
      <div className="flex flex-col gap-3" aria-hidden>
        <Bone className="h-4 w-1/3" />
        {Array.from({ length: rows }, (_, index) => (
          <Bone key={index} className="w-full" />
        ))}
      </div>
    </Loading>
  );
}

/** One figure, as `Stat` draws it: a label, and the figure's line under it. */
export function StatSkeleton({ emphasis = false }: { emphasis?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <Bone className="w-1/2" />
      <Bone className={cn("w-2/3", emphasis ? "h-11" : "h-7")} />
    </div>
  );
}

export function StatGridSkeleton({ tiles = 4 }: { tiles?: number }) {
  return (
    <Loading>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4" aria-hidden>
        {Array.from({ length: tiles }, (_, index) => (
          <StatSkeleton key={index} />
        ))}
      </div>
    </Loading>
  );
}

/**
 * What is on screen while a report is being assembled.
 *
 * Shaped like the page it stands in for — a title, its one control, the
 * headline, the tiles, a panel — so the layout does not jump when the figures
 * arrive. `control` is what sits under the title: the period menu (one
 * button the width of its words), a stepper (two arrows and a word), or
 * nothing; `headline` is whether the page opens on one emphasised tile before
 * its grid, as the dashboard and the cash book do.
 */
export function ReportSkeleton({
  control = "menu",
  headline = "grid",
  tiles = 4,
  actions = false,
  width = "wide",
}: {
  control?: "menu" | "stepper" | "none";
  headline?: "emphasis" | "grid";
  tiles?: number;
  /** A button opposite the title: an export, a "new" one. */
  actions?: boolean;
  /** The width of the `Page` it stands for. */
  width?: PageWidth;
}) {
  return (
    <Loading className={cn("mx-auto w-full", PAGE_WIDTH[width])}>
      <div className="flex flex-col gap-6" aria-hidden>
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-6">
            <TitleBone />
            {actions ? <Bone shape="control" className="w-32" /> : null}
          </div>
          {control === "menu" ? <Bone shape="control" className="w-44" /> : null}
          {control === "stepper" ? (
            <div className="flex gap-2">
              <Bone shape="control" className="w-11" />
              <Bone shape="control" className="w-11" />
              <Bone shape="control" className="w-28" />
            </div>
          ) : null}
        </div>
        {headline === "emphasis" ? <StatSkeleton emphasis /> : null}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
          {Array.from({ length: tiles }, (_, index) => (
            <StatSkeleton key={index} />
          ))}
        </div>
        <Bone shape="panel" className="bg-surface-1 h-64" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Bone shape="panel" className="bg-surface-1 h-56" />
          <Bone shape="panel" className="bg-surface-1 h-56" />
        </div>
      </div>
    </Loading>
  );
}

/**
 * What is on screen while a column of cards is being assembled — the
 * profitability screen, one card per motorcycle under a title, a line of
 * explanation and one folded control.
 */
export function CardStackSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <Loading className="mx-auto w-full max-w-4xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <TitleBone className="w-56" />
            <Bone className="h-4 w-full max-w-prose" />
          </div>
          <Bone shape="control" className="w-40" />
        </div>
        <div className="flex flex-col gap-4">
          {Array.from({ length: cards }, (_, index) => (
            <Bone key={index} shape="panel" className="bg-surface-1 h-64" />
          ))}
        </div>
      </div>
    </Loading>
  );
}

/**
 * The expenses screen while it loads, in the order the screen is read: its
 * title with its actions, the period control beside the search box, the
 * total, the list, then the breakdowns (one on a phone, two on a desk).
 */
export function ExpensesSkeleton() {
  return (
    <Loading className="mx-auto w-full max-w-6xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <TitleBone />
            <div className="flex gap-2">
              <Bone shape="control" className="w-40" />
              <Bone shape="control" className="w-28" />
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Bone shape="control" className="w-36" />
            <Bone shape="control" className="w-full sm:w-80" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <StatSkeleton emphasis />
          <StatSkeleton />
        </div>
        <Bone shape="panel" className="bg-surface-1 h-64" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Bone shape="panel" className="bg-surface-1 h-56" />
          <Bone shape="panel" className="bg-surface-1 hidden h-56 lg:block" />
        </div>
      </div>
    </Loading>
  );
}

/**
 * A record's own page while it loads: the way back, the kind of record, its
 * title and date, then one card with the amount and three facts. Every money
 * record's page is built this way (`RecordHeader`, `RecordAmount`); a page
 * for a thing that has no amount — a motorcycle, a driver, a task — passes
 * `amount={false}` so nothing is drawn where nothing will land.
 */
export function RecordSkeleton({ amount = true }: { amount?: boolean }) {
  return (
    <Loading className="mx-auto w-full max-w-4xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <Bone className="h-4 w-40" />
        <div className="flex flex-col gap-3">
          <Bone className="w-16" />
          <TitleBone className="w-52" />
          <Bone className="h-4 w-40" />
        </div>
        <div className="rounded-panel bg-surface-1 flex flex-col gap-5 p-4 sm:p-6">
          {amount ? (
            <div className="flex flex-col gap-2">
              <Bone className="w-20" />
              <Bone className="h-10 w-44 sm:h-12" />
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {["a", "b", "c"].map((key) => (
              <div key={key} className="flex flex-col gap-2">
                <Bone className="w-24" />
                <Bone className="h-4 w-36" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Loading>
  );
}

/**
 * Today's entry screen while the day is being assembled: a title, the day
 * navigator, then a column of motorcycle cards.
 */
export function DaySkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <Loading className="mx-auto w-full max-w-4xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-6">
            <div className="flex flex-col gap-2">
              <TitleBone />
              <Bone className="h-4 w-56" />
            </div>
            <Bone shape="control" className="w-24" />
          </div>
          <Bone shape="control" className="w-full max-w-md" />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: cards }, (_, index) => (
            <Bone key={index} shape="panel" className="bg-surface-1 h-40" />
          ))}
        </div>
      </div>
    </Loading>
  );
}

/**
 * The settings hub while its sections load: a title and a stack of link cards.
 */
export function SettingsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Loading className="mx-auto w-full max-w-2xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <TitleBone className="w-36" />
        <div className="flex flex-col gap-2">
          {Array.from({ length: rows }, (_, index) => (
            <div
              key={index}
              className="rounded-panel bg-surface-1 flex min-h-14 items-center gap-4 px-4 py-3"
            >
              <Bone className="rounded-control size-10 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Bone className="h-3.5 w-1/3" />
                <Bone className="w-2/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

/**
 * A settings page while it loads: the way back, the title, and a stack of
 * cards each holding a few lines — the shape the profile, security,
 * notifications and operation pages share, which a two-column field grid
 * was standing in for.
 */
export function SettingsPageSkeleton({ cards = 2 }: { cards?: number }) {
  return (
    <Loading className="mx-auto w-full max-w-2xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <Bone className="h-4 w-32" />
        <TitleBone className="w-44" />
        {Array.from({ length: cards }, (_, index) => (
          <div key={index} className="rounded-panel bg-surface-1 flex flex-col gap-4 p-4 sm:p-6">
            <Bone className="h-4 w-1/3" />
            <Bone className="w-2/3" />
            <Bone shape="control" className="w-full" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/**
 * What is on screen while a list of records — the fleet, the roster, the
 * tasks, the logbook — or the form that adds to one is being read.
 *
 * Shaped like the page it stands in for: the title and its one line, the
 * button opposite, the controls the page keeps under its title, then rows at
 * the height `RecordRow` draws them, so nothing jumps when the rows arrive.
 */
export function ListSkeleton({
  rows = 6,
  controls = "none",
  back = false,
  description = true,
  width = "medium",
}: {
  rows?: number;
  /** What sits under the title: a search box, a row of filters, or nothing. */
  controls?: "none" | "search" | "filters";
  /** The way back above the title, for a list that belongs to a record. */
  back?: boolean;
  description?: boolean;
  /** The width of the `Page` it stands for. */
  width?: PageWidth;
}) {
  return (
    <Loading className={cn("mx-auto w-full", PAGE_WIDTH[width])}>
      <div className="flex flex-col gap-6" aria-hidden>
        {back ? <Bone className="h-4 w-32" /> : null}
        <div className="flex items-start justify-between gap-6">
          <div className="flex flex-col gap-2">
            <TitleBone />
            {description ? <Bone className="h-4 w-56" /> : null}
          </div>
          <Bone shape="control" className="w-36" />
        </div>
        {controls === "search" ? <Bone shape="control" className="w-full sm:w-80" /> : null}
        {controls === "filters" ? (
          <div className="flex flex-wrap gap-2">
            <Bone shape="control" className="w-28" />
            <Bone shape="control" className="w-24" />
            <Bone shape="control" className="w-32" />
          </div>
        ) : null}
        <div className="rounded-panel bg-surface-1 divide-line flex flex-col divide-y">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex min-h-14 items-center gap-3 px-4 py-3">
              <Bone shape="round" className="size-9 shrink-0" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Bone className="h-3.5 w-1/2" />
                <Bone className="w-3/4" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

/** A page that is one form, while what it offers — the next number, the drivers — is read. */
export function FormSkeleton({ fields = 6 }: { fields?: number }) {
  return (
    <Loading className="mx-auto w-full max-w-2xl">
      <div className="flex flex-col gap-6" aria-hidden>
        <div className="flex flex-col gap-3">
          <Bone className="h-4 w-24" />
          <TitleBone className="w-48" />
        </div>
        <div className="rounded-panel bg-surface-1 grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
          {Array.from({ length: fields }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <Bone className="h-3.5 w-28" />
              <Bone shape="control" className="w-full" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}
