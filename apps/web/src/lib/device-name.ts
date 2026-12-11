import { describeDevice } from "@/lib/device-label";
import { translateMessage } from "@/lib/messages";

/**
 * What a session or a trusted device is called on its row.
 *
 * Browser and platform when both are known, whichever one is when only one is,
 * and the catalogue's "unknown browser" for a string that says neither — a
 * command-line client, or a browser released after this was written.
 */
export function deviceName(t: unknown, userAgent: string | null): string {
  const device = describeDevice(userAgent);
  if (device.browser && device.platform) {
    return translateMessage(t, "settings.deviceLabel", {
      browser: device.browser,
      platform: device.platform,
    });
  }
  return device.browser ?? device.platform ?? translateMessage(t, "settings.unknownDevice");
}
