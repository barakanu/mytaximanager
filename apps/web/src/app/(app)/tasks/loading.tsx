import { CardStackSkeleton } from "@/components/ui/skeleton";

/** The list while it loads: a title, one control, then panels of rows. */
export default function Loading() {
  return <CardStackSkeleton cards={2} />;
}
