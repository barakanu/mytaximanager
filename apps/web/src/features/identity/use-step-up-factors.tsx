"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface StepUpFactors {
  readonly passkey: boolean;
  readonly totp: boolean;
}

const StepUpContext = createContext<StepUpFactors>({ passkey: false, totp: false });

/** Factors available for re-authentication on irreversible acts. */
export function StepUpProvider({
  factors,
  children,
}: {
  factors: StepUpFactors;
  children: ReactNode;
}) {
  return <StepUpContext.Provider value={factors}>{children}</StepUpContext.Provider>;
}

export function useStepUpFactors(): StepUpFactors {
  return useContext(StepUpContext);
}
