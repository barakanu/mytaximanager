/**
 * Whether a push subscription's endpoint belongs to a browser push service.
 *
 * The server sends a request to every stored endpoint each evening. Taking any
 * URL made that a way to have this server call an address of someone's
 * choosing — another host on its network, or a stranger's service, on a
 * schedule. Only the push services the browsers this application supports
 * actually hand out are accepted, over https, on their default port.
 */

/** Hosts a browser hands out as-is. */
const HOSTS = new Set([
  // Chrome, Edge on Android, Samsung Internet, Opera, Brave: Firebase Cloud Messaging.
  "fcm.googleapis.com",
  "android.googleapis.com",
  // Safari on macOS and iOS.
  "web.push.apple.com",
  // Firefox: Mozilla autopush.
  "updates.push.services.mozilla.com",
]);

/** Services that hand out a host per region or per cluster. */
const HOST_SUFFIXES = [
  ".push.apple.com",
  ".push.services.mozilla.com",
  // Edge on Windows: Windows Push Notification Services.
  ".notify.windows.com",
];

export function isKnownPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return HOSTS.has(host) || HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
