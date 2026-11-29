import { ListSkeleton } from "@/components/ui/skeleton";

/** The way back, the title and its line, then the list of papers. */
export default function Loading() {
  return <ListSkeleton back rows={3} />;
}
