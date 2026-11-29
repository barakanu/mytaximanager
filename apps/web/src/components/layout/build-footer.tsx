import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "@/lib/cn";
import { getBuildInfo } from "@/lib/build-info";

/**
 * Quiet strip naming the build this process is serving.
 *
 * Version, commit, licence and compile time — enough to tell which image or
 * checkout is answering, without competing with the page — and a link to the
 * source of that build, which AGPL-3.0 §13 asks a network service to offer
 * every user (`resolve-build-info.ts` says where it points). Rendered from the
 * layouts so every screen in the shell (and sign-in) carries the same line.
 * Not on paper: the monthly statement a partner is handed is about their
 * money, and a commit hash under it says nothing to them.
 *
 * The page's `contentinfo`: a sibling of `main`, never inside it. Inside
 * `main` a footer has no landmark role, and its label was a label on
 * nothing.
 *
 * One place on every screen: centred, at the foot of the screen when the page
 * is short and after the content when it is long. Every layout that renders it
 * is a column at least a screen tall whose `main` takes the free height, so
 * the line never lands wherever a page happens to end. `shell` is the
 * application's placement — its gutters, and on a phone the room the bottom
 * bar covers; `page` is a standalone column's (sign-in, privacy), which brings
 * its own.
 */
export async function BuildFooter({ placement = "shell" }: { placement?: "shell" | "page" } = {}) {
  const t = await getTranslations("build");
  const format = await getFormatter();
  const app = await getTranslations("app");
  const common = await getTranslations("common");
  const info = getBuildInfo();
  // A build with no recorded time — a bare checkout — shows the catalogue's
  // "nothing" mark, not a dash typed here.
  const builtAt = info.builtAt
    ? format.dateTime(new Date(info.builtAt), "instantShortWithTime")
    : common("noValue");

  return (
    <footer
      role="contentinfo"
      className={cn(
        "text-ink-faint text-center text-xs text-balance print:hidden",
        placement === "shell" &&
          "px-4 pt-10 pb-[calc(var(--above-nav)+1.25rem)] md:px-8 md:pb-6 lg:px-10",
      )}
      data-testid="build-footer"
      aria-label={t("label")}
    >
      <p className="tabular-nums">
        {t("line", {
          name: app("name"),
          version: info.version,
          commit: info.commitShort,
          license: info.license,
          builtAt,
        })}
      </p>
      {info.sourceUrl ? (
        <p>
          <a
            href={info.sourceUrl}
            className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center underline underline-offset-2"
            data-testid="build-source"
          >
            {t("source")}
          </a>
        </p>
      ) : null}
    </footer>
  );
}
