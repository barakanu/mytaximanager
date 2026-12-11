import { createElement, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { OPERATION } from "@mtm/domain";
import { DATE_TIME_FORMATS, type Locale, loadMessages } from "@mtm/platform/i18n";
import { type Rendered, render } from "./render";

/**
 * Mounts `node` the way a page holds it: inside the locale's whole catalogue,
 * on the fleet's clock, with the application's date formats — what the root
 * layout's provider gives every component that formats or translates.
 */
export async function renderInLocale(node: ReactNode, locale: Locale): Promise<Rendered> {
  const messages = await loadMessages(locale);
  return render(
    createElement(NextIntlClientProvider, {
      locale,
      messages,
      timeZone: OPERATION.timeZone,
      formats: { dateTime: DATE_TIME_FORMATS },
      children: node,
    }),
  );
}

/** What a sighted reader sees: everything but the text kept for screen readers. */
export function shownText(element: Element): string {
  return textWithout(element, ".sr-only");
}

/** What a screen reader hears: everything but what is hidden from it. */
export function spokenText(element: Element): string {
  return textWithout(element, '[aria-hidden="true"]');
}

function textWithout(element: Element, selector: string): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(selector)) hidden.remove();
  return flat(copy.textContent ?? "");
}

/**
 * Text with every run of spaces written as one plain space. `Intl` writes its
 * own no-break and narrow no-break spaces, and a component may join runs on a
 * plain one; what a test asserts is the words, not the code point between them.
 */
export function flat(text: string): string {
  return text.replace(/[\s\u00a0\u202f]+/g, " ").trim();
}
