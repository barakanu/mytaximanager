"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

/**
 * Shared chrome for a failure the reader can recover from.
 *
 * Copy comes from next-intl. The global error boundary cannot use that hook
 * (it replaces the root layout), so it renders the same markup with messages
 * passed in.
 *
 * `reference` is the digest, already worded: the one handle that ties what
 * the reader saw to a line in the server log. Faint, because it is for the
 * person they will read it out to, not for them.
 */
export function ErrorScreen({
  title,
  description,
  reference,
  actionLabel,
  onAction,
  homeHref,
  homeLabel,
}: {
  title: string;
  description: string;
  reference?: string | undefined;
  actionLabel?: string;
  onAction?: () => void;
  homeHref: string;
  homeLabel: string;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-7 px-6 py-12">
      <div>
        <span className="rounded-panel bg-critical-soft text-critical inline-flex size-11 items-center justify-center">
          <Icon name="alert" size="1.4rem" />
        </span>
        <h1 className="display text-ink mt-4 text-xl text-balance">{title}</h1>
        <p className="text-ink-faint mt-2 text-sm">{description}</p>
        {reference ? <ErrorReference>{reference}</ErrorReference> : null}
      </div>
      <div className="flex flex-col gap-3">
        {onAction && actionLabel ? (
          <Button type="button" size="lg" icon="sync" onClick={onAction} block>
            {actionLabel}
          </Button>
        ) : null}
        <Link
          href={homeHref as "/"}
          className={buttonClass({ variant: "ghost", size: "md", block: true })}
        >
          {homeLabel}
        </Link>
      </div>
    </main>
  );
}

/** The digest line, drawn the same on every error screen. */
export function ErrorReference({ children }: { children: string }) {
  return (
    <p
      className="text-ink-faint mt-3 text-xs [overflow-wrap:anywhere]"
      data-testid="error-reference"
    >
      {children}
    </p>
  );
}

export function TranslatedErrorScreen({
  reset,
  digest,
}: {
  reset: () => void;
  digest?: string | undefined;
}) {
  const t = useTranslations("errors");
  return (
    <ErrorScreen
      title={t("title")}
      description={t("INTERNAL")}
      reference={digest ? t("reference", { digest }) : undefined}
      actionLabel={t("retry")}
      onAction={reset}
      homeHref="/"
      homeLabel={t("backHome")}
    />
  );
}
