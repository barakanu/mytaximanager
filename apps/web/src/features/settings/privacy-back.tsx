"use client";

import type { MouseEvent, ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";

/**
 * The way back from the privacy page.
 *
 * It is reached from two places — the sign-in screen and the settings — and
 * "Back" used to mean the sign-in screen for both, which for someone signed in
 * meant the dashboard, since the sign-in page sends a session away. The link
 * now names the screen the reader most likely came from, decided on the
 * server from whether they are signed in, and goes back through the history
 * instead when the previous entry is a page of this application: where the
 * Navigation API lists the entries, that is read off it; elsewhere the
 * referrer has to share this origin. Without JavaScript the link goes where
 * it says.
 *
 * The label is the page's to write: translated on the server, it keeps the
 * privacy notice's namespace out of what the browser receives.
 */
export function PrivacyBack({
  fallback,
  children,
}: {
  fallback: "/settings" | "/sign-in";
  children: ReactNode;
}) {
  const goBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!cameFromThisApplication()) return;
    event.preventDefault();
    window.history.back();
  };

  return (
    <TextLink href={fallback} standalone onClick={goBack} data-testid="privacy-back">
      <Icon name="chevronLeft" size="1.05em" />
      {children}
    </TextLink>
  );
}

interface NavigationEntry {
  readonly url: string | null;
}

interface NavigationHistory {
  readonly currentEntry: { readonly index: number } | null;
  entries(): NavigationEntry[];
}

function cameFromThisApplication(): boolean {
  const navigation = (window as Window & { navigation?: NavigationHistory }).navigation;
  if (navigation?.currentEntry) {
    const previous = navigation.entries()[navigation.currentEntry.index - 1];
    // An entry from another origin is listed with no URL: nothing to go back to.
    return typeof previous?.url === "string" && previous.url.startsWith(window.location.origin);
  }
  return window.history.length > 1 && document.referrer.startsWith(`${window.location.origin}/`);
}
