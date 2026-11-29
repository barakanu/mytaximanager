import { cache } from "react";
import type { BusinessDay } from "@mtm/domain";
import { dashboardSummary } from "@mtm/services";
import type { Period } from "@/lib/period";

/**
 * One summary computation per request, shared across Suspense islands.
 *
 * Called with the bounds as strings: `cache` recognises a repeated call by its
 * arguments, and an object built afresh in each island would never match.
 */
const loadDashboardSummary = cache(
  (
    today: BusinessDay,
    from: BusinessDay,
    to: BusinessDay,
    previousFrom: BusinessDay | null,
    previousTo: BusinessDay | null,
  ) =>
    dashboardSummary(
      today,
      from,
      to,
      previousFrom && previousTo ? { from: previousFrom, to: previousTo } : null,
    ),
);

/**
 * The period on screen and the one it is compared with.
 *
 * The bounds as plain strings, for the cache above; the period itself for the
 * wording, which depends on which preset chose those bounds.
 */
export interface DashboardWindow {
  /** The fleet's today, read once by the page: the fleet is counted on it. */
  readonly today: BusinessDay;
  readonly period: Period;
  readonly previousFrom: BusinessDay | null;
  readonly previousTo: BusinessDay | null;
}

/** The summary for the window on screen, computed once however many islands ask. */
export function loadSummary(view: DashboardWindow) {
  return loadDashboardSummary(
    view.today,
    view.period.from,
    view.period.to,
    view.previousFrom,
    view.previousTo,
  );
}
