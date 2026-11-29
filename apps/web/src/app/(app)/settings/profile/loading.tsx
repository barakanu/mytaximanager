import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The profile page while it loads: the account card, the language, the theme. */
export default function Loading() {
  return <SettingsPageSkeleton cards={3} />;
}
