"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { buttonClass } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { cn } from "@/lib/cn";

/**
 * Pricing and help in the public header.
 *
 * On a wide screen they sit in the bar. On a phone they were `hidden`, so the
 * only way to them was the footer: a menu, the same sheet as the signed-in
 * app, names them without a second navigation.
 */
export function PublicNav() {
  const t = useTranslations("marketing");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const linkClass =
    "text-ink-muted hover:text-ink hidden min-h-11 items-center px-2 text-sm sm:inline-flex";

  return (
    <>
      <Link href="/pricing" className={linkClass}>
        {t("navPricing")}
      </Link>
      <Link href="/help" className={linkClass}>
        {t("navHelp")}
      </Link>
      <button
        type="button"
        className={cn(buttonClass({ variant: "ghost", size: "sm" }), "sm:hidden")}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="public-menu"
        onClick={() => setOpen(true)}
      >
        {t("navMenu")}
      </button>
      <Sheet open={open} onClose={close} label={t("navMenu")} testId="public-menu-sheet">
        <nav className="flex flex-col px-2">
          <Link
            href="/pricing"
            className="text-ink flex min-h-11 items-center px-2 text-base"
            onClick={close}
          >
            {t("navPricing")}
          </Link>
          <Link
            href="/help"
            className="text-ink flex min-h-11 items-center px-2 text-base"
            onClick={close}
          >
            {t("navHelp")}
          </Link>
        </nav>
      </Sheet>
    </>
  );
}
