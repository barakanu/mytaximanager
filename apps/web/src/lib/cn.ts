import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Joins class names and lets a later utility win over an earlier one.
 *
 * Without the merge step, `cn("p-2", "p-4")` would emit both and let CSS source
 * order decide — which makes a component's props unable to override its own
 * defaults.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
