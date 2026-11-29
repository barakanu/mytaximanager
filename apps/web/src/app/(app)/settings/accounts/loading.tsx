import { ListSkeleton } from "@/components/ui/skeleton";

/** The accounts list while it is being read: the way back, the title, the rows. */
export default function Loading() {
  return <ListSkeleton back rows={4} description={false} width="narrow" />;
}
