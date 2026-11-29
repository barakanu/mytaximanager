import { Fragment, createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderInLocale, shownText } from "@/test/intl";
import { Tally, TallyBody, TallyRow, TallyTotal } from "./tally";

/**
 * A sum read down a column: its lines and the total they come to are rows of
 * one table, each amount in its own cell at the right, the change in a column
 * of its own — kept in shape by an empty cell on a line that has none — and
 * the total under the line drawn above a sum, in the table's foot.
 */

async function tally({ change }: { change: boolean }) {
  const view = await renderInLocale(
    createElement(Tally, {
      head: { label: "Period", amount: "FCFA", ...(change ? { change: "Change" } : {}) },
      caption: "The period's sum",
      footnote: change ? "Against the 84 days before." : undefined,
      testId: "sum",
      children: createElement(
        Fragment,
        null,
        createElement(
          TallyBody,
          null,
          createElement(TallyRow, {
            label: "Takings",
            amount: "1 155 000",
            note: "target 1 182 000",
            href: "/performance",
            withChange: change,
            change: change ? "+100 %" : undefined,
            testId: "takings",
          }),
          createElement(TallyRow, {
            label: "Written off",
            amount: "-5 000",
            tone: "critical",
            withChange: change,
            testId: "written-off",
          }),
        ),
        createElement(TallyTotal, {
          label: "Result",
          amount: "855 000",
          help: "Takings less expenses.",
          tone: "positive",
          withChange: change,
          testId: "result",
        }),
      ),
    }),
    "en",
  );
  const find = (testId: string) =>
    view.container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  return { view, find };
}

describe("a tally", () => {
  it("is a table whose lines carry their amount in a cell at the right", async () => {
    const { find } = await tally({ change: false });
    const table = find("sum");
    expect(table.tagName).toBe("TABLE");
    expect(table.querySelector("caption")?.textContent).toBe("The period's sum");
    const takings = find("takings");
    expect(takings.querySelector("th")?.getAttribute("scope")).toBe("row");
    expect(takings.querySelector("td")?.textContent).toBe("1 155 000");
    expect(shownText(takings)).toContain("target 1 182 000");
  });

  it("names the rows' column for a reader's software only, and the amount's unit for everyone", async () => {
    const { find } = await tally({ change: false });
    const heads = [...find("sum").querySelectorAll("thead th")];
    expect(heads).toHaveLength(2);
    expect(heads[0]?.querySelector(".sr-only")?.textContent).toBe("Period");
    expect(heads[1]?.textContent).toBe("FCFA");
  });

  it("puts the total in the table's foot, under the line above a sum", async () => {
    const { find } = await tally({ change: false });
    const total = find("result");
    expect(total.closest("tfoot")).not.toBeNull();
    expect(total.className).toContain("border-t");
    expect(total.querySelector("td")?.className).toContain("text-positive");
    // Its explanation folds beside its label.
    expect(total.querySelector("details")).not.toBeNull();
  });

  it("links a line to the screen its figure is read from", async () => {
    const { find } = await tally({ change: false });
    expect(find("takings-link").getAttribute("href")).toBe("/performance");
  });

  it("keeps a change column in shape, and says once what it is measured against", async () => {
    const { find, view } = await tally({ change: true });
    for (const line of ["takings", "written-off", "result"]) {
      expect(find(line).querySelectorAll("td"), line).toHaveLength(2);
    }
    expect(find("takings").querySelectorAll("td")[1]?.textContent).toBe("+100 %");
    expect(find("written-off").querySelectorAll("td")[1]?.textContent).toBe("");
    expect(shownText(view.container)).toContain("Against the 84 days before.");
  });

  it("draws a line that takes off the sum in the tone it is given", async () => {
    const { find } = await tally({ change: false });
    expect(find("written-off").querySelector("td")?.className).toContain("text-critical");
  });
});
