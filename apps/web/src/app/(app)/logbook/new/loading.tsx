import { FormSkeleton } from "@/components/ui/skeleton";

/** The note's form while its choices load: a way back, a title, one card of fields. */
export default function Loading() {
  return <FormSkeleton fields={5} />;
}
