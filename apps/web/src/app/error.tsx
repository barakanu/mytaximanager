"use client";

import { useEffect } from "react";
import { log } from "@mtm/platform/observability";
import { TranslatedErrorScreen } from "@/components/layout/error-screen";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // The digest is the only handle tying what the reader saw to a line in the
  // server log. Dropping it leaves a report of "it broke" and nothing to search.
  useEffect(() => {
    log("error", "ui.error", { digest: error.digest ?? null });
  }, [error]);

  return <TranslatedErrorScreen reset={reset} digest={error.digest} />;
}
