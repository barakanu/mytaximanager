import { ReportSkeleton } from "@/components/ui/skeleton";

/** The capital while it loads: no period, the "new" button, one lead figure, then the cards. */
export default function Loading() {
  return <ReportSkeleton control="none" headline="emphasis" tiles={3} actions />;
}
