import { SettingsPageSkeleton } from "@/components/ui/skeleton";

/** The security page while it loads: credentials, devices, connections. */
export default function Loading() {
  return <SettingsPageSkeleton cards={3} />;
}
