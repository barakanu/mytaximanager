import { FormSkeleton } from "@/components/ui/skeleton";

/** The form, while the motorcycles it offers are being read. */
export default function Loading() {
  return <FormSkeleton fields={5} />;
}
