"use client";

import { Component, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/page";

/**
 * A report's island that fails on its own.
 *
 * A report is seven Suspense islands; the only error boundary above them was
 * the route's, so a debt query that failed replaced the cash figure, the
 * tiles and the chart with one error card. Wrapped in this, the island that
 * failed says so where it stood and offers to load again, and the figures
 * beside it stay.
 */
class Boundary extends Component<
  { readonly fallback: (reset: () => void) => ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (this.state.failed) return this.props.fallback(() => this.setState({ failed: false }));
    return this.props.children;
  }
}

export function IslandBoundary({ children }: { children: ReactNode }) {
  const t = useTranslations("errors");
  const router = useRouter();
  return (
    <Boundary
      fallback={(reset) => (
        <Notice tone="critical" role="alert" testId="island-failed">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {t("sectionFailed")}
            <Button
              variant="ghost"
              size="sm"
              icon="sync"
              onClick={() => {
                reset();
                router.refresh();
              }}
            >
              {t("retry")}
            </Button>
          </span>
        </Notice>
      )}
    >
      {children}
    </Boundary>
  );
}
