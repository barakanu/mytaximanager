import { describe, expect, it } from "vitest";
import { type CsvValue, UTF8_BOM, csvRow } from "./csv";

/** One cell, written as a row of one. */
const csvField = (value: CsvValue) => csvRow([value]);

describe("a cell of a row", () => {
  it("leaves an ordinary value alone", () => {
    expect(csvField("Fuel")).toBe("Fuel");
    expect(csvField(4200)).toBe("4200");
  });

  it("writes nothing for an absent value", () => {
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
  });

  it("quotes a value carrying a separator", () => {
    // A description is free text typed on a phone: it will contain commas.
    expect(csvField("Chain, sprocket and labour")).toBe('"Chain, sprocket and labour"');
  });

  it("quotes and doubles an embedded quote", () => {
    expect(csvField('Repair "urgent"')).toBe('"Repair ""urgent"""');
  });

  it("quotes a value carrying a line break", () => {
    expect(csvField("first\r\nsecond")).toBe('"first\r\nsecond"');
    expect(csvField("first\nsecond")).toBe('"first\nsecond"');
  });

  it("does not let a value escape its own field", () => {
    // The failure this prevents: a description ending a row early and shifting
    // every column after it, which is how a figure ends up under the wrong
    // heading in somebody's spreadsheet.
    const row = csvRow(["2026-09-07", 'a "quoted", broken\nvalue', 4200]);
    expect(row.split(",").length).toBeGreaterThan(3);
    expect(row).toBe('2026-09-07,"a ""quoted"", broken\nvalue",4200');
  });
});

describe("UTF8_BOM", () => {
  it("is the byte-order mark, and not the empty string it looks like", () => {
    // The character is invisible in the source, so an editor that strips it
    // leaves a constant that reads the same and opens every export as mojibake.
    // Expected by code point for the same reason: a literal mark here would be
    // stripped along with it. What an export streams around it — the mark, the
    // header, CRLF after each row — is held byte for byte by
    // packages/services/tests/reporting/golden.
    expect(UTF8_BOM).toBe(String.fromCodePoint(0xfeff));
  });
});

describe("formula injection", () => {
  it("neutralises text a spreadsheet would run as a formula", () => {
    expect(csvField('=HYPERLINK("http://example.invalid")')).toBe(
      '"\'=HYPERLINK(""http://example.invalid"")"',
    );
    expect(csvField("+33 6 00")).toBe("'+33 6 00");
    expect(csvField("-rent")).toBe("'-rent");
    expect(csvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvField("\tcmd")).toBe("'\tcmd");
  });

  it("leaves numbers, including negative amounts written as text, as numbers", () => {
    expect(csvField(-4000)).toBe("-4000");
    expect(csvField("-40.00")).toBe("-40.00");
    expect(csvField("+12")).toBe("+12");
    expect(csvField("Garage")).toBe("Garage");
  });
});
