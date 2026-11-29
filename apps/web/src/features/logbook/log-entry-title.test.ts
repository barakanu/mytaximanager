import { describe, expect, it } from "vitest";
import { logEntryTitle } from "./log-entry-title";

describe("the line a list shows for a note", () => {
  it("is the first line that says something, with its spaces collapsed", () => {
    expect(logEntryTitle("\n\n  Accident  at the  roundabout.\nPolice came.")).toBe(
      "Accident at the roundabout.",
    );
    expect(logEntryTitle("Windows line\r\nends")).toBe("Windows line");
  });

  it("keeps a short line whole", () => {
    expect(logEntryTitle("Chain replaced")).toBe("Chain replaced");
    expect(logEntryTitle("x".repeat(80))).toBe("x".repeat(80));
  });

  it("cuts a long line on a word when one falls near the end, and marks the cut", () => {
    const words = "word ".repeat(30).trim(); // 149 characters
    const title = logEntryTitle(words);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title.endsWith("…")).toBe(true);
    // Sixteen words fill the eighty characters exactly; the cut lands on the space after them.
    expect(title).toBe(`${"word ".repeat(16).trim()}…`);
  });

  it("cuts a long word mid-way rather than shows nothing", () => {
    expect(logEntryTitle("y".repeat(200))).toBe(`${"y".repeat(80)}…`);
    expect(logEntryTitle("short " + "z".repeat(200), 40)).toBe(`short ${"z".repeat(34)}…`);
  });

  it("has nothing to show for a blank note", () => {
    expect(logEntryTitle("   \n  ")).toBe("");
  });
});
