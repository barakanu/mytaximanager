import { RecordSkeleton } from "@/components/ui/skeleton";

/** A task's page while it loads: the way back, its title, then its facts — no amount. */
export default function Loading() {
  return <RecordSkeleton amount={false} />;
}
