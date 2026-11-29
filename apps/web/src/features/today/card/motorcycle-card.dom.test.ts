import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { type DayEntry, toBusinessDay } from "@mtm/domain";
import { renderInLocale } from "@/test/intl";
import type { DayRow } from "@/features/today/day-row";
import type { CardState } from "@/features/today/use-day-entries";
import { MotorcycleCard } from "./motorcycle-card";

/**
 * One motorcycle's card on the day's screen, as a finger meets it: the one tap
 * that records nine days in ten, the form behind the two quieter buttons, and
 * a refusal said on the card. What the slip decides is `useEntryForm`'s, tested
 * beside it; this proves the card and its form hand the manager's taps to it.
 */

const ROW: DayRow = {
  motorcycleId: "0192f3a4-5b6c-7d8e-9f01-23456789abcd",
  number: 7,
  make: "Boxer",
  status: "ACTIVE",
  dailyTarget: 6_000,
  owed: { kind: "DUE" },
  driver: { name: "Lise Meitner" },
  recorded: null,
  repaidApart: 0,
  advances: [],
  uninsured: false,
  uncoveredRider: false,
};

const OPEN: CardState = { kind: "open", refusal: null };

async function card(row: DayRow = ROW, state: CardState = OPEN, lead = true) {
  const onRecord = vi.fn(async (_entry: DayEntry, _origin: string) => true);
  const view = await renderInLocale(
    createElement(MotorcycleCard, {
      day: toBusinessDay("2026-09-27"),
      today: toBusinessDay("2026-09-27"),
      row,
      state,
      lead,
      onRecord,
      focusRef: () => undefined,
    }),
    "en",
  );
  const find = (testId: string) =>
    view.container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return { onRecord, view, find };
}

/** Sets a controlled field's value the way typing does, so React sees it. */
async function type(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = Object.getPrototypeOf(element) as object;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}

async function click(element: HTMLElement | null) {
  expect(element).not.toBeNull();
  await act(async () => element!.click());
}

describe("the day's card", () => {
  it("names its motorcycle and rider, and records the target in one tap", async () => {
    const { onRecord, view, find } = await card();
    const section = find("motorcycle-7")!;
    expect(section.getAttribute("aria-labelledby")).toBe("motorcycle-7-title");
    expect(view.container.querySelector("#motorcycle-7-title")?.textContent).toContain("7");
    expect(section.textContent).toContain("Lise Meitner");
    expect(find("collect-full")?.hasAttribute("data-card-primary")).toBe(true);

    await click(find("collect-full"));
    expect(onRecord).toHaveBeenCalledWith(
      { amount: 6_000, type: "FULL_DAY", reason: null, note: null },
      "tap",
    );
  });

  it("names a rider whose paper no longer covers the day", async () => {
    const covered = await card();
    expect(covered.find("uncovered-rider-7")).toBeNull();
    await covered.view.unmount();

    const { find } = await card({ ...ROW, uncoveredRider: true });
    expect(find("uncovered-rider-7")?.textContent).toContain("valid paper");
  });

  it("keeps a stood-down motorcycle quiet about the rider's papers", async () => {
    const { find } = await card({
      ...ROW,
      uncoveredRider: true,
      owed: {
        kind: "STOOD_DOWN",
        reason: "REPAIR",
        standDownId: null,
        since: toBusinessDay("2026-09-20"),
        until: null,
      },
    });
    expect(find("uncovered-rider-7")).toBeNull();
  });

  it("wears the accent on the next card to record only", async () => {
    const next = await card(ROW, OPEN, true);
    expect(next.find("collect-full")?.className).toContain("bg-accent");
    await next.view.unmount();
    const later = await card(ROW, OPEN, false);
    expect(later.find("collect-full")?.className).not.toContain("bg-accent");
    expect(later.find("collect-full")?.hasAttribute("data-card-primary")).toBe(true);
  });

  it("keeps collect bright and offers a rider when nobody is on duty", async () => {
    const { onRecord, view, find } = await card({
      ...ROW,
      owed: { kind: "NO_DRIVER" },
      driver: null,
    });
    expect(find("collect-full")?.hasAttribute("data-card-primary")).toBe(true);
    expect(find("collect-full")?.className).toContain("bg-accent");
    const assign = find("assign-driver");
    expect(assign?.hasAttribute("data-card-primary")).toBe(false);
    expect(assign?.getAttribute("href")).toBe(
      `/fleet/${ROW.motorcycleId}?assignFrom=2026-09-27#rider`,
    );
    expect(find("record-no-driver")).toBeNull();
    expect(view.container.textContent).toContain("already counts as a loss");
    expect(onRecord).not.toHaveBeenCalled();
  });

  it("carves an advance repayment out of the money handed over", async () => {
    const { onRecord, find } = await card({
      ...ROW,
      advances: [
        {
          debtId: "0192f3a4-5b6c-7d8e-9f01-23456789abce",
          kind: "ADVANCE",
          outstanding: 2_000,
          openedOn: toBusinessDay("2026-09-01"),
        },
        {
          debtId: "0192f3a4-5b6c-7d8e-9f01-23456789abcf",
          kind: "ADVANCE",
          outstanding: 4_000,
          openedOn: toBusinessDay("2026-09-10"),
        },
      ],
    });
    await click(find("record-other"));
    const open = find("retention-open");
    expect(open?.textContent).toContain("6");
    await click(open);
    expect(find("retention")).not.toBeNull();

    await type(
      find("retention-advance") as HTMLSelectElement,
      "0192f3a4-5b6c-7d8e-9f01-23456789abcf",
    );
    await type(find("amount") as HTMLInputElement, "8000");
    await type(find("retention-amount") as HTMLInputElement, "2000");
    expect(find("retention-read-back")?.textContent).toContain("repaid");
    expect(find("reason")).toBeNull();
    // The cash box until the manager says otherwise, and the read-back says which.
    const account = find("retention-account") as HTMLSelectElement;
    expect(account.value).toBe("CASH");
    await type(account, "MAINTENANCE_FUND");
    expect(find("retention-read-back")?.textContent).toContain("Maintenance fund");

    await click(find("save"));
    expect(onRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 6_000,
        retention: {
          debtId: "0192f3a4-5b6c-7d8e-9f01-23456789abcf",
          amount: 2_000,
          account: "MAINTENANCE_FUND",
        },
      }),
      "amount",
    );
  });

  it("reads back what the rider paid back on their own that day, before and after the takings", async () => {
    const open = await card({ ...ROW, repaidApart: 3_000 });
    expect(open.find("repaid-apart")?.textContent).toContain("3");
    expect(open.find("repaid-apart")?.textContent).toContain("repaid separately");

    const settled = await card(
      { ...ROW, repaidApart: 3_000 },
      { kind: "recorded", entry: { amount: 6_000, type: "FULL_DAY", reason: null, note: null } },
    );
    expect(settled.find("repaid-apart")?.textContent).toContain("repaid separately");
    expect((await card()).find("repaid-apart")).toBeNull();
  });

  it("keeps the insurance and paper warnings once the takings are folded to a row", async () => {
    const { find } = await card(
      { ...ROW, uninsured: true, uncoveredRider: true },
      { kind: "recorded", entry: { amount: 6_000, type: "FULL_DAY", reason: null, note: null } },
    );
    expect(find("uninsured-7")?.textContent).toContain("insurance");
    expect(find("uncovered-rider-7")?.textContent).toContain("valid paper");
  });

  it("asks why a figure short of the target is short before it records it", async () => {
    const { onRecord, view, find } = await card();
    await click(find("record-other"));
    const form = view.container.querySelector("form")!;
    expect(find("reason")).toBeNull();

    await type(find("amount") as HTMLInputElement, "2500");
    // The phone keyboard's "done" submits the form, as Save does.
    await act(async () => form.requestSubmit());
    expect(onRecord).not.toHaveBeenCalled();
    const reason = find("reason") as HTMLSelectElement;
    expect(reason).not.toBeNull();

    await type(reason, "BREAKDOWN");
    await click(find("save"));
    expect(onRecord).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 2_500, type: "PARTIAL", reason: "BREAKDOWN" }),
      "amount",
    );
  });

  it("goes back to its buttons when the form is cancelled", async () => {
    const { view, find } = await card();
    await click(find("record-none"));
    expect(find("reason")).not.toBeNull();
    const cancel = [...view.container.querySelectorAll("button")].find(
      (button) => button.type === "button" && button.textContent === "Cancel",
    );
    await click(cancel ?? null);
    expect(find("collect-full")).not.toBeNull();
    expect(view.container.querySelector("form")).toBeNull();
  });

  it("says a refusal on the card, in the reader's words", async () => {
    const { view } = await card(ROW, {
      kind: "open",
      refusal: { key: "validation.futureDate", params: { day: "2026-09-27" } },
    });
    const alert = view.container.querySelector('[role="alert"]');
    expect(alert?.textContent).not.toBe("");
    expect(alert?.textContent).not.toContain("validation.");
  });
});
