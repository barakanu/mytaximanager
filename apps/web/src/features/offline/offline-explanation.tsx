"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { WORKER_MESSAGES } from "@/lib/offline/kept-pages";

/**
 * What this page can honestly say about the day's entry screen.
 *
 * The worker keeps that screen for a start with no network — but only once it
 * has been loaded with one, and not after a sign-out, which forgets it. The
 * sentence here used to promise it regardless. Now the worker is asked whether
 * it holds the page, and the answer picks one of two sentences; until it
 * answers, or when there is no worker to ask, the page says only what is true
 * either way.
 */

type Answer = "unknown" | "kept" | "notKept";

/** How long the worker gets to answer before the page stops waiting for it. */
const ANSWER_TIMEOUT_MS = 2000;

export function OfflineExplanation() {
  const t = useTranslations("sync");
  const [answer, setAnswer] = useState<Answer>("unknown");

  useEffect(() => {
    let cancelled = false;
    void askWorker().then((kept) => {
      if (cancelled || kept === null) return;
      setAnswer(kept ? "kept" : "notKept");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <p
      className="text-ink-faint text-sm"
      data-testid="offline-explanation"
      data-day-kept={answer === "unknown" ? undefined : String(answer === "kept")}
    >
      {answer === "kept"
        ? t("dayPageKept")
        : answer === "notKept"
          ? t("dayPageNotKept")
          : t("explainOffline")}
    </p>
  );
}

/**
 * Whether the worker holds the day's entry page: `null` when there is no
 * worker controlling this page, or it did not answer in time.
 *
 * A `MessageChannel` rather than a broadcast: the answer belongs to this page,
 * and `public/sw.js` replies on the port it is handed (`WORKER_MESSAGES`).
 */
async function askWorker(): Promise<boolean | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const worker =
    navigator.serviceWorker.controller ??
    (await navigator.serviceWorker.ready.then((registration) => registration.active));
  if (!worker) return null;

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), ANSWER_TIMEOUT_MS);
    channel.port1.onmessage = (event: MessageEvent<{ type?: unknown; dayKept?: unknown }>) => {
      clearTimeout(timer);
      const { type, dayKept } = event.data ?? {};
      resolve(type === WORKER_MESSAGES.keptPages && typeof dayKept === "boolean" ? dayKept : null);
    };
    worker.postMessage({ type: WORKER_MESSAGES.askKeptPages }, [channel.port2]);
  });
}
