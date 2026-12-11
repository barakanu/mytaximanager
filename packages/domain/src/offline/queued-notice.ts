import type { Connectivity } from "./connectivity";

/**
 * What a form says once its entry is on the device and not yet on the server.
 *
 * "It will send when the network returns" is only true when there is no
 * network, or none that leads here. Said while the entry is on its way over a
 * slow but working connection, it tells the manager to expect nothing until
 * something changes — and he puts the phone away with the request still
 * running. Online and reachable, the honest sentence is that the entry is
 * being sent.
 */
export function savedNoticeKey({
  connection,
  reachable,
}: Connectivity): "sync.savedOffline" | "sync.savedSending" {
  return connection === "offline" || !reachable ? "sync.savedOffline" : "sync.savedSending";
}
