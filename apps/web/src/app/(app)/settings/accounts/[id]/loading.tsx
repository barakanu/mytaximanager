import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** An account's own page, while it is being read: its details and its access. */
export default function Loading() {
  return <SettingsPageSkeleton cards={2} />;
}
