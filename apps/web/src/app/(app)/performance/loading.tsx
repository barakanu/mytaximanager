import { ReportSkeleton } from "@/components/ui/skeleton";

/** Performance while it loads: the export, the period menu, the rate, then three tiles. */
export default function Loading() {
  return <ReportSkeleton control="menu" headline="emphasis" tiles={3} actions />;
}
