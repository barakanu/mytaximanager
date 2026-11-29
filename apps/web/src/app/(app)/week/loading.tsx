import { ReportSkeleton } from "@/components/ui/skeleton";

/** The week while it loads: the copy button, the week stepper, then the four tiles. */
export default function Loading() {
  return <ReportSkeleton control="stepper" headline="grid" tiles={4} actions />;
}
