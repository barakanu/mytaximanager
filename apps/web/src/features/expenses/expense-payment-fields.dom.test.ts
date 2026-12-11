import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { renderInLocale } from "@/test/intl";
import { unmountAll } from "@/test/render";
import { SettlementChoice } from "./expense-payment-fields";

/**
 * Paid now or on credit: a cost that is owed is asked when its bill falls
 * due, and that day lies ahead — the one date on the form that may.
 */

const TODAY = toBusinessDay("2026-09-15");
const DAY = toBusinessDay("2026-09-10");

async function choice(props: { onCredit: boolean; day?: string; dueOn?: string }) {
  const view = await renderInLocale(
    createElement(SettlementChoice, {
      onCredit: props.onCredit,
      onCreditChange: () => {},
      dueOn: props.dueOn ?? "",
      onDueOnChange: () => {},
      day: props.day ?? DAY,
      today: TODAY,
      testId: "settlement",
    }),
    "fr",
  );
  return view.container;
}

afterEach(unmountAll);

describe("SettlementChoice", () => {
  it("asks no due date of a cost paid now", async () => {
    const container = await choice({ onCredit: false });
    expect(container.querySelector<HTMLSelectElement>('[data-testid="settlement"]')!.value).toBe(
      "PAID",
    );
    expect(container.querySelector('input[name="dueOn"]')).toBeNull();
  });

  it("lets a cost on credit fall due after today, and never before the day of the cost", async () => {
    const container = await choice({ onCredit: true, dueOn: "2026-10-15" });
    const due = container.querySelector<HTMLInputElement>('input[name="dueOn"]')!;
    expect(due.max).toBe("");
    expect(due.min).toBe(DAY);
    expect(due.value).toBe("2026-10-15");
    // A due date ahead of the fleet's today is a date the form accepts.
    expect(due.validity.rangeOverflow).toBe(false);
  });

  it("has no floor while what was typed for the day is not a day yet", async () => {
    const container = await choice({ onCredit: true, day: "" });
    expect(container.querySelector<HTMLInputElement>('input[name="dueOn"]')!.min).toBe("");
  });
});
