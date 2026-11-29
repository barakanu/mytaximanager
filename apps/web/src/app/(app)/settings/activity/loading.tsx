import { ListSkeleton } from "@/components/ui/skeleton";

/** The activity journal while it is being read. */
export default function Loading() {
  return <ListSkeleton back rows={6} description controls="filters" width="narrow" />;
}
