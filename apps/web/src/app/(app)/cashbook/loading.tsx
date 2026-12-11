import { ReportSkeleton } from "@/components/ui/skeleton";

/** The cash book while it loads: the export, the period menu, the balance, then the statement. */
export default function Loading() {
  return <ReportSkeleton control="menu" headline="emphasis" tiles={4} actions />;
}
