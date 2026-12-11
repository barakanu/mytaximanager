"use client";

import { Button } from "@/components/ui/button";

/**
 * Opens the browser's print dialogue, which is also how a page becomes a PDF
 * on every phone and desk this runs on. The sheet under `@media print` in
 * `globals.css` decides what the page looks like there; this button is not
 * part of it.
 */
export function PrintButton({ label, testId }: { label: string; testId?: string }) {
  return (
    <Button
      variant="secondary"
      icon="print"
      onClick={() => window.print()}
      className="print:hidden"
      data-testid={testId}
    >
      {label}
    </Button>
  );
}
