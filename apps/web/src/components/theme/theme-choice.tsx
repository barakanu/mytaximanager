"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { ThemePreference } from "@/lib/theme";
import { applyTheme } from "./apply-theme";

/**
 * Light, dark, or as the phone says — for this device.
 *
 * Three radios drawn as one segmented control: a choice among three that
 * applies the moment it is made, with nothing to submit. The page recolours at
 * once, and the route is refreshed so what the server renders next agrees.
 */
export function ThemeChoice({ current }: { current: ThemePreference }) {
  const t = useTranslations("settings");
  const router = useRouter();
  const [choice, setChoice] = useState<ThemePreference>(current);

  const options: { value: ThemePreference; label: string; icon: IconName }[] = [
    { value: "system", label: t("themeSystem"), icon: "device" },
    { value: "light", label: t("themeLight"), icon: "sun" },
    { value: "dark", label: t("themeDark"), icon: "moon" },
  ];

  const choose = (preference: ThemePreference) => {
    setChoice(preference);
    applyTheme(preference);
    router.refresh();
  };

  return (
    <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0" data-testid="theme-choice">
      <legend className="text-ink-muted mb-2 text-sm font-medium">{t("theme")}</legend>
      <div className="grid grid-cols-3 gap-1">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "rounded-control flex min-h-11 cursor-pointer items-center justify-center gap-2 px-2",
              "text-center text-sm font-medium transition-colors",
              "has-[:focus-visible]:outline-accent-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
              choice === option.value
                ? "bg-fill-strong text-ink"
                : "text-ink-muted hover:bg-fill hover:text-ink",
            )}
          >
            <input
              type="radio"
              name="theme"
              value={option.value}
              checked={choice === option.value}
              onChange={() => choose(option.value)}
              className="sr-only"
              data-testid={`theme-${option.value}`}
            />
            <Icon name={option.icon} size="1.1em" />
            <span className="min-w-0">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
