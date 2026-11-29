import { RecordSkeleton } from "@/components/ui/skeleton";

/** A motorcycle's own page, while it is being read: no amount, it is not a money record. */
export default function Loading() {
  return <RecordSkeleton amount={false} />;
}
