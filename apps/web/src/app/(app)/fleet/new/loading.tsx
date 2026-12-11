import { FormSkeleton } from "@/components/ui/skeleton";

/** The form, while the next number and the drivers are being read. */
export default function Loading() {
  return <FormSkeleton fields={10} />;
}
