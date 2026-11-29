import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("errors");
  return { title: t("pageNotFound") };
}

export default async function NotFound() {
  const t = await getTranslations("errors");

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-7 px-6 py-12">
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
    </main>
  );
}
