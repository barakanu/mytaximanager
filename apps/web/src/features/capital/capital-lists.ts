import type { Route } from "next";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { hrefWith } from "@/lib/routes";
import { flagParam } from "@/lib/search-params";

/** The capital screen's two lists, each paged on its own. */
type CapitalList = "contributions" | "payouts";

/** Rows of a list shown before the reader asks for the whole of it. */
export const LIST_LIMIT = 20;

export interface ShownList<Row> {
  readonly rows: readonly Row[];
  /** Rows beyond what is shown exist. */
  readonly more: boolean;
  /** How many the heading says are shown, when that is fewer than exist. */
  readonly cutAt: number | undefined;
}

/**
 * The two lists as the address asks for them.
 *
 * The most recent twenty by default; the whole list — bounded like every
 * long list, so a phone never renders a decade of apports — for the reader
 * who asks, with `?contributions=all` or `?payouts=all`. Each link keeps the
 * other list as it was.
 */
export interface CapitalLists {
  /** Whether the list is shown whole. */
  readonly every: (list: CapitalList) => boolean;
  /** How many rows of it to read: one more than shown, so "more" is known without a count. */
  readonly limit: (list: CapitalList) => number;
  /** This page with the list shown whole, keeping the other as it was. */
  readonly showAll: (list: CapitalList) => Route;
  /** This page with the list back to its latest rows, keeping the other as it was. */
  readonly latest: (list: CapitalList) => Route;
  /**
   * The list the "show all" link lands in. The anchor is one element with one
   * id, so it goes in the list that was just opened whole — and nowhere when
   * both are, since the address cannot say which was asked for last.
   */
  readonly anchorIn: CapitalList | null;
}

export function capitalLists(params: Record<string, string | string[] | undefined>): CapitalLists {
  const whole = {
    contributions: flagParam(params.contributions, "all"),
    payouts: flagParam(params.payouts, "all"),
  };
  const address = (contributions: boolean, payouts: boolean): Route =>
    hrefWith("/capital", {
      contributions: contributions ? "all" : undefined,
      payouts: payouts ? "all" : undefined,
    });
  return {
    every: (list) => whole[list],
    limit: (list) => (whole[list] ? MOST_ROWS : LIST_LIMIT) + 1,
    showAll: (list) =>
      address(whole.contributions || list === "contributions", whole.payouts || list === "payouts"),
    latest: (list) =>
      address(whole.contributions && list !== "contributions", whole.payouts && list !== "payouts"),
    anchorIn:
      whole.contributions && !whole.payouts
        ? "contributions"
        : whole.payouts && !whole.contributions
          ? "payouts"
          : null,
  };
}

/**
 * What a list shows: its first page, or the whole list cut at `MOST_ROWS`.
 *
 * Read with one row more than the cut, so "more" is known without a count
 * query. The heading says how many are on screen whenever that is fewer than
 * exist — including the capped whole, which is the most recent six hundred
 * and says so rather than passing for everything.
 */
export function shown<Row>(rows: readonly Row[], every: boolean): ShownList<Row> {
  const limit = every ? MOST_ROWS : LIST_LIMIT;
  const more = rows.length > limit;
  return { rows: rows.slice(0, limit), more, cutAt: more ? limit : undefined };
}
