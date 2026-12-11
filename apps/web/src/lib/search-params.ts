import { startOfMonth, toBusinessDay, type BusinessDay } from "@mtm/domain";
import { isUuid } from "./uuid";

/**
 * Every reader of the URL, in one place.
 *
 * A search parameter arrives however anybody wrote the link: absent, empty,
 * repeated (`?q=a&q=b` is an array in a page's `searchParams`), or `null` from
 * `URLSearchParams.get` in a route handler. The screens used to each keep a
 * `firstValue` of their own, nine copies that had drifted over `null` and over
 * what an id was allowed to be. They read through the helpers below instead,
 * and the readers of a day, a month and a search term sit beside them.
 *
 * None of them fails. A hand-edited or out-of-date link falls back to the
 * screen's default rather than to an error page: whoever mistyped it wants
 * figures, not a lecture. The write path refuses bad input on its own account,
 * so this is convenience rather than the thing standing between a typo and the
 * ledger.
 */

/** One parameter, as a page or a route handler receives it. */
export type SearchValue = string | readonly string[] | null | undefined;

/** The first value of a parameter; `undefined` when it is absent. */
export function firstParam(value: SearchValue): string | undefined {
  return (typeof value === "string" ? value : value?.[0]) ?? undefined;
}

/**
 * A parameter that names a record: its id, or nothing — a hand-edited link
 * filters on nobody.
 *
 * With `offered`, only one of those records: a form pre-filled from a link
 * (`/tasks/new?motorcycle=…`) opens on a choice its select holds, and a link
 * naming a motorcycle since sold leaves the choice open instead.
 */
export function idParam(
  value: SearchValue,
  offered?: readonly { readonly id: string }[],
): string | undefined {
  const first = firstParam(value);
  if (!isUuid(first)) return undefined;
  return !offered || offered.some((item) => item.id === first) ? first : undefined;
}

/**
 * Whether a switch in the URL is on: `?edit=1`, `?history=all`.
 *
 * On only when its first value is the one the screen writes, so a link carrying
 * the key with any other value reads as off, like an absent one.
 */
export function flagParam(value: SearchValue, on = "1"): boolean {
  return firstParam(value) === on;
}

/**
 * A day, as `?day=YYYY-MM-DD`.
 *
 * A malformed or future date falls back to the current operating day: a link
 * shared between two people can outlive the day it was written on. A day
 * before the activity's first (`start`) opens that first day: nothing is
 * recorded before it, and the calendar stops there. `null` for a day that is
 * not the business's own — a paper's issue — which has no floor.
 */
export function resolveDayParam(
  requested: SearchValue,
  today: BusinessDay,
  start: BusinessDay | null,
): BusinessDay {
  const value = firstParam(requested);
  if (!value) return today;
  try {
    const day = toBusinessDay(value);
    if (day > today) return today;
    return start !== null && day < start ? start : day;
  } catch {
    return today;
  }
}

/**
 * A month, as `?month=YYYY-MM`, answered as its first day — a business day, so
 * it can be handed to a service. A malformed month, or one the fleet has not
 * reached, falls back to the month under way; one before the activity's first
 * month, to that first month.
 */
export function resolveMonthParam(
  requested: SearchValue,
  today: BusinessDay,
  start: BusinessDay,
): BusinessDay {
  const current = startOfMonth(today);
  const value = firstParam(requested);
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return current;
  try {
    const first = toBusinessDay(`${value}-01`);
    if (first > current) return current;
    const firstMonth = startOfMonth(start);
    return first < firstMonth ? firstMonth : first;
  } catch {
    return current;
  }
}

/**
 * As long as the search box accepts. Beyond it the words are the filter's, not
 * a term. One constant for the box and for every reader, so a screen cannot
 * accept on one side what it cuts on the other: the search runs on the server,
 * so the term arrives in a URL anybody can write, and the box's `maxLength` is
 * a courtesy.
 */
export const MOST_SEARCH_CHARACTERS = 200;

/** The words of a `?q=`, trimmed and capped; empty when there is nothing to search for. */
export function readSearchTerm(value: SearchValue): string {
  return firstParam(value)?.trim().slice(0, MOST_SEARCH_CHARACTERS) ?? "";
}

/**
 * What of a screen's query the trail keeps beside its path: the dates and the
 * ledger account, each a short code. A search term can be a person's name and
 * stays off it. The browser that sends a view and the route that records it
 * read the query through this one function, so what one sends the other keeps.
 */
const VIEW_QUERY = ["from", "to", "period", "account"] as const;
const VIEW_QUERY_VALUE = /^[A-Za-z0-9-]{1,32}$/;

/** The kept part of a query, `from=…&to=…`; empty when nothing is kept. */
export function viewQuery(params: { get(name: string): string | null }): string {
  const kept = new URLSearchParams();
  for (const key of VIEW_QUERY) {
    const value = params.get(key);
    if (value && VIEW_QUERY_VALUE.test(value)) kept.set(key, value);
  }
  return kept.toString();
}
