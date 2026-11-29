"use client";

import type { ReactNode } from "react";
import { type FleetTerms, adoptFleetTerms } from "@/lib/fleet-terms";

/**
 * Hands the terms the server read to the browser's components, and to the
 * server's rendering of them, before anything under it renders.
 *
 * Adopted during render rather than in an effect: an effect runs after the
 * children have rendered, with the seed's currency. Adopting the same terms
 * twice changes nothing, so a render React repeats is harmless.
 */
export function FleetTermsProvider({
  terms,
  children,
}: {
  terms: FleetTerms;
  children: ReactNode;
}) {
  adoptFleetTerms(terms);
  return children;
}
