import { act, createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { renderInLocale } from "@/test/intl";
import { unmountAll } from "@/test/render";
import { PaymentFields } from "./payment-fields";

/**
 * A payment's fields: the amount starts where the form was opened, follows
 * the length and the plan as they are chosen, and the extra fields appear only
 * where the form asks for them.
 */

afterEach(unmountAll);

const DEFAULTS = {
  amount: 7_777,
  months: 1,
  method: "MOBILE_MONEY",
  paidOn: "2026-10-15",
  today: "2026-10-16",
  plan: "ESSENTIAL",
} as const;

async function fields(extra: { withPlan?: boolean; withNote?: boolean; withReference: boolean }) {
  const view = await renderInLocale(
    createElement(PaymentFields, {
      defaults: DEFAULTS,
      months: [1, 3, 12],
      currencyCode: "XOF",
      errors: {},
      ...extra,
    }),
    "fr",
  );
  return view.container;
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("PaymentFields", () => {
  it("opens on the figure given, then prices each length chosen", async () => {
    const container = await fields({ withReference: true });
    const amount = () => container.querySelector<HTMLInputElement>('input[name="amount"]')!.value;
    expect(amount()).toBe("7777");
    await act(async () => choose(container.querySelector('select[name="months"]')!, "3"));
    expect(amount()).toBe("15000");
    await act(async () => choose(container.querySelector('select[name="months"]')!, "12"));
    expect(amount()).toBe("50000");
    expect(container.querySelector('input[name="payerReference"]')).not.toBeNull();
    expect(container.querySelector('select[name="plan"]')).toBeNull();
    expect(container.querySelector('input[name="note"]')).toBeNull();
  });

  it("prices the plan the operator chooses, and takes a note", async () => {
    const container = await fields({ withReference: false, withPlan: true, withNote: true });
    await act(async () => choose(container.querySelector('select[name="plan"]')!, "FLEET"));
    expect(container.querySelector<HTMLInputElement>('input[name="amount"]')!.value).toBe("25000");
    expect(container.querySelector('input[name="note"]')).not.toBeNull();
    expect(container.querySelector('input[name="payerReference"]')).toBeNull();
  });
});
