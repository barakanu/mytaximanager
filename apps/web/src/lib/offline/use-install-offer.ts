"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  installOffer,
  listenForInstallOffer,
  onInstallOfferChange,
  type InstallOffer,
} from "./install-offer";

/**
 * The deferred install event for this tab, if Chromium has offered one.
 * Starts the shared listener on first mount.
 */
export function useInstallOffer(): InstallOffer | null {
  useEffect(() => listenForInstallOffer(), []);
  return useSyncExternalStore(onInstallOfferChange, installOffer, () => null);
}
