import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import type { SourceOfLine } from "./journal";
import {
  dayHref,
  driverPapersHref,
  editDriverHref,
  editMotorcycleHref,
  hrefWith,
  inviteReturnPath,
  noticeHref,
  monthHref,
  motorcycleHref,
  newDriverPaperHref,
  papersHref,
  performanceHref,
  profitabilityHref,
  safeInviteNext,
  sourceHref,
  weekHref,
  withHash,
} from "./routes";
import { resolveDayParam, resolveMonthParam } from "./search-params";

describe("noticeHref", () => {
  it("opens billing, the named receipt, and nothing else", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(noticeHref("/billing")).toBe("/billing");
    expect(noticeHref(`/billing/receipts/${id}`)).toBe(`/billing/receipts/${id}`);
    expect(noticeHref("/admin")).toBe("/notices");
    expect(noticeHref(`/billing/receipts/${id}/extra`)).toBe("/notices");
  });
});

describe("hrefWith", () => {
  it("leaves the path bare when nothing survives", () => {
    expect(hrefWith("/cashbook", { account: undefined })).toBe("/cashbook");
  });

  it("drops undefined keys and keeps the order of the rest", () => {
    expect(hrefWith("/expenses", { period: "month", category: undefined, q: "fuel" })).toBe(
      "/expenses?period=month&q=fuel",
    );
  });

  it("escapes a value rather than pasting it in", () => {
    expect(hrefWith("/expenses", { q: "pièces & huile" })).toBe(
      "/expenses?q=pi%C3%A8ces+%26+huile",
    );
  });
});

describe("safeInviteNext", () => {
  it("accepts only an invitation path", () => {
    expect(safeInviteNext(inviteReturnPath("token-1"))).toBe("/invite/token-1");
    expect(safeInviteNext("/invite/token-1")).toBe("/invite/token-1");
    expect(safeInviteNext("/today")).toBeNull();
    expect(safeInviteNext("https://evil.example/invite/x")).toBeNull();
    expect(safeInviteNext("/invite/../admin")).toBeNull();
    expect(safeInviteNext("/invite/token?x=1")).toBeNull();
  });
});

describe("withHash", () => {
  it("lands on an element, after the query", () => {
    expect(withHash(hrefWith("/logbook", { through: "n-1" }), "new-rows")).toBe(
      "/logbook?through=n-1#new-rows",
    );
  });
});

describe("the fleet's addresses", () => {
  it("encode the id as one segment, whatever it holds", () => {
    expect(motorcycleHref("a/b")).toBe("/fleet/a%2Fb");
    expect(papersHref("m-1")).toBe("/fleet/m-1/papers");
    expect(driverPapersHref("d-1")).toBe("/drivers/d-1/papers");
    expect(newDriverPaperHref("d-1", "LICENCE")).toBe("/drivers/d-1/papers?kind=LICENCE#new-paper");
  });

  it("open a record on its correction form", () => {
    expect(editMotorcycleHref("m-1")).toBe("/fleet/m-1?edit=1#edit");
    expect(editDriverHref("d-1")).toBe("/drivers/d-1?edit=1#edit");
  });

  it("open a report on one motorcycle", () => {
    expect(performanceHref("m-1")).toBe("/performance?motorcycle=m-1#motorcycle-m-1");
    expect(performanceHref("m-1", { period: "month" })).toBe(
      "/performance?period=month&motorcycle=m-1#motorcycle-m-1",
    );
    expect(profitabilityHref("m-1")).toBe("/profitability#motorcycle-m-1");
  });
});

describe("a day, a week, a month", () => {
  const TODAY = toBusinessDay("2026-09-25");
  const START = toBusinessDay("2025-01-01");

  it("are written the way the pages read them back", () => {
    expect(dayHref(toBusinessDay("2026-09-09"))).toBe("/today?day=2026-09-09");
    expect(resolveDayParam("2026-09-09", TODAY, START)).toBe("2026-09-09");
    expect(monthHref(toBusinessDay("2026-08-14"))).toBe("/statement?month=2026-08");
    expect(resolveMonthParam("2026-08", TODAY, START)).toBe("2026-08-01");
    expect(weekHref(toBusinessDay("2026-09-21"))).toBe("/week?start=2026-09-21");
  });
});

describe("sourceHref", () => {
  const none: SourceOfLine = {
    revenue: null,
    expense: null,
    contribution: null,
    repayment: null,
    debt: null,
    sale: null,
    payout: null,
  };

  it("opens each money document on its record page", () => {
    expect(sourceHref({ ...none, revenue: { id: "r-1" } })).toBe("/revenues/r-1");
    expect(sourceHref({ ...none, expense: { id: "e-1" } })).toBe("/expenses/e-1");
    expect(sourceHref({ ...none, contribution: { id: "c-1" } })).toBe("/contributions/c-1");
    expect(sourceHref({ ...none, payout: { id: "p-1" } })).toBe("/payouts/p-1");
    expect(sourceHref({ ...none, debt: { id: "d-1" } })).toBe("/debts/d-1");
    expect(sourceHref({ ...none, repayment: { id: "rp-1" } })).toBe("/repayments/rp-1");
    expect(sourceHref({ ...none, sale: { id: "s-1" } })).toBe("/sales/s-1");
  });

  it("opens a transfer or adjustment on the movement's group", () => {
    expect(sourceHref({ ...none, kind: "TRANSFER", groupId: "g-1" })).toBe("/transfers/g-1");
    expect(sourceHref({ ...none, kind: "ADJUSTMENT", groupId: "g-2" })).toBe("/transfers/g-2");
  });

  it("links nowhere for a line that names no record", () => {
    expect(sourceHref(none)).toBeNull();
  });
});
