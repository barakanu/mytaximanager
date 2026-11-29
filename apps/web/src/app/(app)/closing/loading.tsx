import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The closing while it loads: how far the books are closed, and the form. */
export default function Loading() {
  return <SettingsPageSkeleton cards={1} />;
}
