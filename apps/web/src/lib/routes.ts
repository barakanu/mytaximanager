import type { Route } from "next";
import { type Account, type BusinessDay } from "@mtm/domain";
import type { SourceOfLine } from "./journal";

/**
 * Every address the application links to, built in one place.
 *
 * `typedRoutes` checks a literal href against the pages that exist, but a
 * function that builds one — a record's page from its id, a screen with its
 * filters in the query string — answers a plain string the checker cannot
 * follow, and the pages used to cast each of those `as Route`: 67 casts, each
 * one an address nothing checked. The builders are here instead, and `route`
 * below is the one place a built string becomes a `Route`. It takes the path
 * as a `Route<T>`, so every template in this file is still checked against the
 * route table — `/fleets/${id}` does not compile — and the linter refuses an
 * `as Route` anywhere else (`mtm/no-route-casts` in oxlint.config.ts).
 *
 * Ids are encoded as path segments: every id is a uuid today, and a segment
 * that is always encoded cannot become a path when that stops being true.
 */
function route<T extends string>(path: Route<T>): Route {
  return path as Route;
}

const segment = encodeURIComponent;

/**
 * A path with these search parameters; an undefined value leaves its key out.
 *
 * The list screens each used to keep their own copy of this loop, and the
 * copies had already drifted over which filters they carried. One loop means
 * a screen decides what it carries in one object literal and every link on the
 * page is built from it.
 *
 * A paging cursor never belongs in that literal: a cursor read under one
 * filter means nothing under another, so `through` is only ever passed as an
 * explicit change, which is what resets paging when a filter moves.
 */
export function hrefWith(path: Route, params: Record<string, string | undefined>): Route {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, value);
  }
  const suffix = query.toString();
  return suffix ? route(`${path}?${suffix}`) : path;
}

/**
 * A post-sign-in return path that may only be an open invitation. Anything
 * else (external URL, path traversal, arbitrary internal page) is refused so
 * a crafted link cannot bounce the session elsewhere.
 */
export function inviteReturnPath(token: string): Route {
  return route(`/invite/${segment(token)}`);
}

/** Whether `next` is a safe invitation return from the sign-in page. */
export function safeInviteNext(next: string | null | undefined): Route | null {
  if (!next || typeof next !== "string") return null;
  if (!next.startsWith("/invite/")) return null;
  if (next.includes("://") || next.includes("//", 1) || next.includes("..")) return null;
  const token = next.slice("/invite/".length);
  if (!token || token.includes("/") || token.includes("?")) return null;
  return inviteReturnPath(token);
}

/** The same address, landing on the element with this id. */
export function withHash(href: Route, id: string): Route {
  return route(`${href}#${segment(id)}`);
}

// Money records: each opens its own page.

export const revenueHref = (id: string): Route => route(`/revenues/${segment(id)}`);
export const expenseHref = (id: string): Route => route(`/expenses/${segment(id)}`);
export const contributionHref = (id: string): Route => route(`/contributions/${segment(id)}`);
export const payoutHref = (id: string): Route => route(`/payouts/${segment(id)}`);
export const repaymentHref = (id: string): Route => route(`/repayments/${segment(id)}`);
export const saleHref = (id: string): Route => route(`/sales/${segment(id)}`);
export const debtHref = (id: string): Route => route(`/debts/${segment(id)}`);
/** A transfer or an adjustment, named by the group its two legs share. */
export const transferHref = (groupId: string): Route => route(`/transfers/${segment(groupId)}`);
/** A count of one account on one day. */
export const cashCountHref = (id: string): Route => route(`/cash-counts/${segment(id)}`);

/** The form that counts `account` on `day`. */
export function newCashCountHref(day: BusinessDay, account: Account): Route {
  return hrefWith("/cashbook/counts/new", { day, account });
}

// The rest of the books and the fleet.

export const taskHref = (id: string): Route => route(`/tasks/${segment(id)}`);
export const logEntryHref = (id: string): Route => route(`/logbook/${segment(id)}`);
export const accountHref = (id: string): Route => route(`/settings/accounts/${segment(id)}`);
/** The element id of a partner's line on the capital screen. */
export const partnerAnchor = (partnerId: string): string => `partner-${partnerId}`;

// The subscription, and the operator's console.

/** A payment's receipt, for the fleet that paid it. */
export const receiptHref = (paymentId: string): Route =>
  route(`/billing/receipts/${segment(paymentId)}`);

/** A notice only ever opens billing, or the receipt it names. Anything else stays on the list. */
export function noticeHref(href: string): Route {
  if (href === "/billing") return "/billing";
  const paymentId = /^\/billing\/receipts\/([0-9a-f-]{36})$/i.exec(href)?.[1];
  return paymentId ? receiptHref(paymentId) : "/notices";
}
/** One fleet, as the operator follows it. */
export const adminFleetHref = (fleetId: string): Route =>
  route(`/admin/fleets/${segment(fleetId)}`);
/** One account, as the console's support desk reads it. */
export const adminAccountHref = (userId: string): Route =>
  route(`/admin/accounts/${segment(userId)}`);
/** A fleet's receipt, as the operator reads it. */
export const adminReceiptHref = (fleetId: string, paymentId: string): Route =>
  route(`/admin/receipts/${segment(fleetId)}/${segment(paymentId)}`);
/** The page an invitation link opens. */
export const invitationHref = (token: string): Route => route(`/invite/${segment(token)}`);

/** Forced WebAuthn enrollment after sign-in (or after choosing a password). */
export const enrollMfaHref = (): Route => route("/enroll-mfa");
/** Passkey assertion after a password, before a session opens. */
export const mfaHref = (): Route => route("/mfa");

/**
 * A partner, named: their line of the capital, which every role can open.
 * Their account's page is the manager's alone, and a partner reading another
 * partner's name must not be led to a page that refuses them.
 */
export const partnerHref = (partnerId: string): Route =>
  withHash("/capital", partnerAnchor(partnerId));
export const motorcycleHref = (id: string): Route => route(`/fleet/${segment(id)}`);
export const driverHref = (id: string): Route => route(`/drivers/${segment(id)}`);
/** A motorcycle's papers, on the page that lists and renews them. */
export const papersHref = (motorcycleId: string): Route =>
  route(`/fleet/${segment(motorcycleId)}/papers`);
/** A driver's papers, on the page that lists and renews them. */
export const driverPapersHref = (driverId: string): Route =>
  route(`/drivers/${segment(driverId)}/papers`);

/**
 * A motorcycle's papers, opened on the form that records a new one of `kind`
 * issued on `issuedOn`: where an insurance just paid for is followed up.
 */
export const newPaperHref = (motorcycleId: string, kind: string, issuedOn: string): Route =>
  withHash(hrefWith(papersHref(motorcycleId), { kind, issuedOn }), "new-paper");

/**
 * A driver's papers, opened on the form that records a new one of `kind`.
 */
export const newDriverPaperHref = (driverId: string, kind: string): Route =>
  withHash(hrefWith(driverPapersHref(driverId), { kind }), "new-paper");

/** A motorcycle's own page, opened on its correction form. */
export const editMotorcycleHref = (id: string): Route => route(`/fleet/${segment(id)}?edit=1#edit`);

/**
 * A motorcycle's own page, opened on the form that gives it a rider from
 * `day`: where a day with nobody on duty is answered.
 */
export const assignRiderHref = (motorcycleId: string, day: BusinessDay): Route =>
  withHash(hrefWith(motorcycleHref(motorcycleId), { assignFrom: day }), "rider");

/** A motorcycle's own page, on its immobilisations. */
export const standDownsHref = (motorcycleId: string): Route =>
  withHash(motorcycleHref(motorcycleId), "immobilisation");

/**
 * The expense form, opened on the repair an immobilisation of this
 * motorcycle calls for: what returning it to service offers next.
 */
export const repairExpenseHref = (motorcycleId: string, standDownId: string): Route =>
  hrefWith("/expenses/new", {
    motorcycle: motorcycleId,
    standDown: standDownId,
    category: "REPAIR",
  });

/** A driver's own page, opened on their correction form. */
export const editDriverHref = (id: string): Route => route(`/drivers/${segment(id)}?edit=1#edit`);

// Screens opened on one day, week, month or motorcycle, the way their pages
// read the URL back (`@/lib/search-params`).

/** The day's entry screen. */
export const dayHref = (day: BusinessDay): Route => route(`/today?day=${day}`);

/** The week containing a day. */
export const weekHref = (day: BusinessDay): Route => route(`/week?start=${day}`);

/** The statement of the month a day falls in. */
export const monthHref = (day: BusinessDay): Route => route(`/statement?month=${day.slice(0, 7)}`);

/**
 * The performance screen, opened on this motorcycle's own days — over the
 * period the linking screen shows, when it shows one (`periodQuery`).
 */
export function performanceHref(motorcycleId: string, period: Record<string, string> = {}): Route {
  return withHash(
    hrefWith("/performance", { ...period, motorcycle: motorcycleId }),
    `motorcycle-${motorcycleId}`,
  );
}

/** The profitability screen, opened on this motorcycle's card. */
export const profitabilityHref = (motorcycleId: string): Route =>
  route(`/profitability#motorcycle-${segment(motorcycleId)}`);

/**
 * Where a journal line's record is read.
 *
 * A reversal carries the same record as the line it cancels, so it links to the
 * same place: the correction is read beside what it corrected. A transfer or
 * adjustment is its own record and opens on the movement's group.
 */
export function sourceHref(line: SourceOfLine): Route | null {
  if (line.revenue) return revenueHref(line.revenue.id);
  if (line.expense) return expenseHref(line.expense.id);
  if (line.contribution) return contributionHref(line.contribution.id);
  if (line.payout) return payoutHref(line.payout.id);
  if (line.debt) return debtHref(line.debt.id);
  if (line.repayment) return repaymentHref(line.repayment.id);
  if (line.sale) return saleHref(line.sale.id);
  if (line.cashCount) return cashCountHref(line.cashCount.id);
  if (line.groupId && (line.kind === "TRANSFER" || line.kind === "ADJUSTMENT")) {
    return transferHref(line.groupId);
  }
  return null;
}

/**
 * A screen the trail recorded. A segment is a name or an id. A scheme, a
 * host, or a query stays out: the row opens the page, not whatever followed.
 */
const SCREEN_SEGMENT = /^[A-Za-z0-9-]+$/;

export function screenHref(path: string): Route | null {
  const pathname = path.split("?")[0] ?? "";
  if (pathname === "/") return route("/");
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return null;
  const segments = pathname.slice(1).split("/");
  if (!segments.every((segment) => SCREEN_SEGMENT.test(segment))) return null;
  return route(pathname as Route<string>);
}
