import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderInLocale, shownText } from "@/test/intl";
import { unmountAll } from "@/test/render";
import { FleetStateBadge } from "./fleet-state";
import { PaymentStatusBadge, hasReceipt } from "@/features/billing/payment-status";

/** Where a fleet stands, and where a payment stands, in the tags the console reads. */

afterEach(unmountAll);

async function badge(props: Parameters<typeof FleetStateBadge>[0]) {
  const view = await renderInLocale(createElement(FleetStateBadge, props), "en");
  const tag = view.container.querySelector("[data-status]")!;
  return { status: tag.getAttribute("data-status"), text: shownText(tag), tone: tag.className };
}

describe("FleetStateBadge", () => {
  it("names a suspension, a trial run out and a lapsed payment as closed", async () => {
    expect(await badge({ status: "SUSPENDED", mayWrite: false, daysLeft: null })).toMatchObject({
      status: "suspended",
      text: "Suspended",
    });
    expect(await badge({ status: "TRIAL", mayWrite: false, daysLeft: -3 })).toMatchObject({
      status: "lapsed",
      text: "Trial over",
    });
    expect(await badge({ status: "ACTIVE", mayWrite: false, daysLeft: -1 })).toMatchObject({
      status: "lapsed",
      text: "Payment lapsed",
    });
  });

  it("counts the days left, and warns inside the last week", async () => {
    const trial = await badge({ status: "TRIAL", mayWrite: true, daysLeft: 20 });
    expect(trial).toMatchObject({ status: "trial", text: "Trial · 20 days" });
    expect(trial.tone).not.toContain("warning");
    expect((await badge({ status: "TRIAL", mayWrite: true, daysLeft: 0 })).text).toBe(
      "Trial · last day",
    );
    const paying = await badge({ status: "ACTIVE", mayWrite: true, daysLeft: 3 });
    expect(paying).toMatchObject({ status: "paying", text: "Paid · 3 days" });
    expect(paying.tone).toContain("warning");
    expect((await badge({ status: "ACTIVE", mayWrite: true, daysLeft: null })).text).toBe(
      "Paid · no end",
    );
  });
});

describe("PaymentStatusBadge", () => {
  it("words each state, and only a confirmed or voided payment has a receipt", async () => {
    for (const [status, words] of [
      ["DECLARED", "Awaiting confirmation"],
      ["CONFIRMED", "Confirmed"],
      ["REJECTED", "Not found"],
      ["VOIDED", "Voided"],
    ] as const) {
      const view = await renderInLocale(createElement(PaymentStatusBadge, { status }), "en");
      expect(shownText(view.container)).toBe(words);
    }
    expect(
      ["DECLARED", "CONFIRMED", "REJECTED", "VOIDED"].map((status) => hasReceipt(status as never)),
    ).toEqual([false, true, false, true]);
  });

  it("labels a withdrawn declaration apart from a payment the operator could not find", async () => {
    const view = await renderInLocale(
      createElement(PaymentStatusBadge, { status: "REJECTED", withdrawn: true }),
      "en",
    );
    expect(shownText(view.container)).toBe("Declaration withdrawn");
  });
});
