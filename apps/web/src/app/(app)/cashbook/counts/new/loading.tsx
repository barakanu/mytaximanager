import { FormSkeleton } from "@/components/ui/skeleton";

/** The count form while the day's balance is read. */
export default function Loading() {
  return <FormSkeleton fields={3} />;
}
