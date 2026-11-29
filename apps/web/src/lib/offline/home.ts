import { isFleetManager, type Role } from "@mtm/domain";
import {
  type DeviceStore,
  onDeviceValueChange,
  readDeviceValue,
  writeDeviceValue,
} from "./device-value";

/**
 * Which screen is home for the account last signed in on this device.
 *
 * A manager starts the day on the entry screen; a partner opens the overview.
 * The shell knows this from the session, but the offline page is served by
 * the worker in place of whatever was asked for, with no session to read, and
 * it used to send everyone to the day's entry — a screen a partner may only
 * read. The signed-in layout writes the answer down here, and the offline
 * page reads it back.
 *
 * A device value (`device-value.ts`), like the settled moment beside this: one
 * word, readable without waiting, and shared by every tab of the origin. A
 * browser that refuses it falls back to the entry screen, which is what the
 * page offered before; nothing worse.
 */

const KEY = "mtm.offline.home";

export type Home = "/today" | "/dashboard";

/** The one rule, shared with the shell's `data-home-href`. */
export function homeFor(role: Role): Home {
  return isFleetManager(role) ? "/today" : "/dashboard";
}

/** Called by the signed-in layout, for the account whose session the tab holds. */
export function rememberHome(home: Home, store?: DeviceStore | null): void {
  writeDeviceValue(KEY, home, store);
}

/** The home last written down, or nothing on a device nobody has signed in on. */
export function rememberedHome(store?: DeviceStore | null): Home | null {
  const value = readDeviceValue(KEY, store);
  return value === "/today" || value === "/dashboard" ? value : null;
}

/** Hears another tab write the home down. Returns the way to stop listening. */
export function onHomeChange(listener: () => void): () => void {
  return onDeviceValueChange(KEY, () => listener());
}
