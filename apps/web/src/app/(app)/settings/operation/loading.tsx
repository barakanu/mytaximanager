import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The operation page while it loads: the defaults, the zone, currency and peg. */
export default function Loading() {
  return <SettingsPageSkeleton cards={2} />;
}
