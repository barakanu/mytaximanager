import { ReportSkeleton } from "@/components/ui/skeleton";

/** The statement while it loads: print and copy, the month stepper, then the four tiles. */
export default function Loading() {
  return <ReportSkeleton control="stepper" headline="grid" tiles={4} actions />;
}
