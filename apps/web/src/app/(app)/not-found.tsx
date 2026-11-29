import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

/**
 * A record that is not there, said inside the application.
 *
 * `notFound()` is thrown by the record pages (`lib/load-record.ts`) for an id
 * that names nothing — a link kept from before a void, a mistyped address. The
 * root `not-found` answered it by replacing the whole shell, navigation and
 * sync badge included, with a screen that offered only the home page. This one
 * renders below the shell, like `error.tsx` beside it: the way to every other
 * screen stays where it was.
 */
export default async function AppNotFound() {
  const t = await getTranslations("errors");

  return (
    <div
      role="status"
      data-testid="app-not-found"
      className="rounded-panel bg-surface-1 mx-auto flex w-full max-w-md flex-col gap-6 p-6"
    >
      <div>
        <span className="rounded-panel bg-surface-2 text-ink-faint inline-flex size-11 items-center justify-center">
          <Icon name="info" size="1.4rem" />
        </span>
        <h1 className="display text-ink mt-4 text-xl text-balance">{t("pageNotFound")}</h1>
        <p className="text-ink-faint mt-2 text-sm">{t("pageNotFoundHelp")}</p>
      </div>
      <ButtonLink href="/" variant="primary" size="lg" block>
        {t("backHome")}
      </ButtonLink>
    </div>
  );
}
