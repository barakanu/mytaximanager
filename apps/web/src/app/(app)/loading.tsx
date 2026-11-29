import { ReportSkeleton } from "@/components/ui/skeleton";

/**
 * Every screen in the shell, while its figures are being assembled.
 *
 * Each page folder keeps a `loading.tsx` of its own that names one of the
 * shared shapes in `components/ui/skeleton.tsx`, even where six pages share a
 * shape (the money records' `RecordSkeleton`). A boundary higher up — one
 * `loading.tsx` for a `(records)` group — is not drawn again when the reader
 * moves between two pages under it that differ only by their id, such as a
 * correction and the original it links to: the boundary is already showing,
 * and a navigation is a transition, which keeps the old page on screen with
 * no sign that a tap was taken until the new one is ready.
 */
export default function Loading() {
  return <ReportSkeleton />;
}
