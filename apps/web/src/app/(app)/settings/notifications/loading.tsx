import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The notifications page while it loads: the reminders, the weekly summary. */
export default function Loading() {
  return <SettingsPageSkeleton cards={2} />;
}
