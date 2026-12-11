import { ReportSkeleton } from "@/components/ui/skeleton";

/** The overview while it loads: the period menu, the cash tile, then three tiles. */
export default function Loading() {
  return <ReportSkeleton control="menu" headline="emphasis" tiles={3} />;
}
