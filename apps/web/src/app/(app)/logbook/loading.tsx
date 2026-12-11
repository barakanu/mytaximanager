import { ListSkeleton } from "@/components/ui/skeleton";

/**
 * The logbook while it loads: its title and one line under it, the row of
 * filters, then the list — the shape the page takes, so nothing jumps when
 * the notes arrive.
 */
export default function Loading() {
  return <ListSkeleton controls="filters" rows={5} />;
}
