import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The reminders and alerts page while it loads: its four cards. */
export default function Loading() {
  return <SettingsPageSkeleton cards={4} />;
}
