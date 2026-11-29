import { ReportSkeleton } from "@/components/ui/skeleton";

/** The debts while they load: no period control, the "new" button, then three tiles. */
export default function Loading() {
  return <ReportSkeleton control="none" headline="grid" tiles={3} actions width="medium" />;
}
