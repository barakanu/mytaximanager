"use client";

import { createContext, useContext } from "react";
import type { ClaimTone } from "@/components/ui/tones";

/** What a form may do with the toast: answer its last tap. */
interface ToastApi {
  push: (tone: ClaimTone, text: string) => void;
}

/** Provided by `ToastProvider` (`toast.tsx`), read by `useToast`. */
export const ToastContext = createContext<ToastApi | null>(null);

/** Outside the provider — a form rendered alone in a unit test — a push goes nowhere. */
const NO_TOASTS: ToastApi = { push: () => undefined };

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NO_TOASTS;
}
