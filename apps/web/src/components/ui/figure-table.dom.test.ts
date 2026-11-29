import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { render } from "@/test/render";
import { FigureTable } from "./figure-table";

/**
 * Things compared figure by figure: a table at every width, a row each, the
 * row's name its header, a column marked `wide` left to a desk, and the
 * totals in the table's foot under a stronger line.
 */

interface Row {
  readonly id: string;
  readonly name: string;
  readonly takings: number;
  readonly target: number;
}

const ROWS: readonly Row[] = [
  { id: "a", name: "Moto 1", takings: 27_000, target: 24_000 },
  { id: "b", name: "Moto 2", takings: 18_000, target: 30_000 },
];

async function table(rowTestId?: (row: Row) => string, rowNote?: (row: Row) => string | null) {
  const view = await render(
    createElement(FigureTable<Row>, {
      caption: "Per motorcycle",
      rowHeaderLabel: "Motorcycle",
      rowHeader: (row) => row.name,
      columns: [
        { key: "takings", header: "Takings", cell: (row) => row.takings },
        { key: "target", header: "Target", wide: true, cell: (row) => row.target },
        { key: "note", header: "Note", text: true, cell: (row) => `${row.name} note` },
      ],
      rows: ROWS,
      rowKey: (row) => row.id,
      ...(rowTestId ? { rowTestId } : {}),
      ...(rowNote ? { rowNote } : {}),
      total: { label: "Total", cells: { takings: 45_000 } },
      testId: "compared",
    }),
  );
  return view.container.querySelector<HTMLTableElement>('[data-testid="compared"]')!;
}

describe("a table of figures", () => {
  it("is one row per thing compared, its name the row's header", async () => {
    const rows = (await table()).querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    const header = rows[0]?.querySelector("th");
    expect(header?.getAttribute("scope")).toBe("row");
    expect(header?.textContent).toBe("Moto 1");
    expect(rows[0]?.getAttribute("data-testid")).toBe("data-row");
  });

  it("leaves a desk's columns out on a phone, head and cells alike", async () => {
    const element = await table();
    const targetHead = [...element.querySelectorAll("thead th")].find(
      (cell) => cell.textContent === "Target",
    );
    expect(targetHead?.className).toContain("hidden");
    expect(targetHead?.className).toContain("md:table-cell");
    for (const row of element.querySelectorAll("tbody tr")) {
      expect(row.querySelectorAll("td")[1]?.className).toContain("md:table-cell");
      expect(row.querySelectorAll("td")[0]?.className).not.toContain("hidden");
    }
  });

  it("aligns figures at the end and words at the start", async () => {
    const cells = (await table()).querySelectorAll("tbody tr")[0]!.querySelectorAll("td");
    expect(cells[0]?.className).toContain("text-right");
    expect(cells[0]?.className).toContain("tabular-nums");
    expect(cells[2]?.className).toContain("text-left");
  });

  it("adds up under a stronger line, a column with no total left empty", async () => {
    const total = (await table()).querySelector("tfoot tr")!;
    expect(total.className).toContain("border-line-strong");
    expect(total.querySelector("th")?.textContent).toBe("Total");
    const cells = total.querySelectorAll("td");
    expect(cells[0]?.textContent).toBe("45000");
    expect(cells[1]?.textContent).toBe("");
  });

  it("names a row by its own test id when asked", async () => {
    const rows = (await table((row) => `row-${row.id}`)).querySelectorAll("tbody tr");
    expect([...rows].map((row) => row.getAttribute("data-testid"))).toEqual(["row-a", "row-b"]);
  });

  it("draws a row's note on a line of its own, across every column, told to the row", async () => {
    const element = await table(undefined, (row) => (row.takings < row.target ? "Short" : null));
    const rows = [...element.querySelectorAll("tbody tr")];
    // The first row has nothing to say: no line is drawn for it.
    expect(rows.map((row) => row.getAttribute("data-testid") ?? "note")).toEqual([
      "data-row",
      "data-row",
      "note",
    ]);
    const note = rows[2]!.querySelector("td")!;
    expect(note.textContent).toBe("Short");
    expect(note.getAttribute("colspan")).toBe("4");
    const header = rows[1]!.querySelector("th")!;
    expect(note.getAttribute("headers")).toBe(header.id);
    expect(header.id).not.toBe("");
  });
});
