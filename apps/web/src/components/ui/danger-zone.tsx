import type { ReactNode } from "react";
import type { IconName } from "@/components/ui/icon";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";

/**
 * An act that cannot be undone, folded away and marked as such.
 *
 * Withdrawing a driver's data, erasing an account, signing every device out
 * and closing the books each drew the same thing by hand — a danger-toned
 * disclosure, a critical notice saying what the act does, and a tinted box
 * around the form — and the four copies had already drifted over the padding
 * and the ring. One component, so the fifth irreversible act cannot look less
 * dangerous than the first four.
 *
 * The contents mount on the first open: none of these is what a page is
 * visited for, and the closing form starts computing a preview as soon as it
 * exists. `testId` addresses the panel, which is there before its contents.
 */
export function DangerZone({
  summary,
  help,
  icon,
  children,
  testId,
}: {
  summary: ReactNode;
  /** What the act does, and that it cannot be undone. Left out where the heading above already says so. */
  help?: ReactNode;
  icon?: IconName | undefined;
  children: ReactNode;
  testId?: string | undefined;
}) {
  return (
    <LazyDisclosure summary={summary} tone="danger" icon={icon} testId={testId}>
      <Inset tone="critical" className="flex flex-col gap-3">
        {help ? <Notice tone="critical">{help}</Notice> : null}
        {children}
      </Inset>
    </LazyDisclosure>
  );
}
