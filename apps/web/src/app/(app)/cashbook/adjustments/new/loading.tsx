import { FormSkeleton } from "@/components/ui/skeleton";

/** The adjustment form while the fleet's today is read. */
export default function Loading() {
  return <FormSkeleton fields={5} />;
}
