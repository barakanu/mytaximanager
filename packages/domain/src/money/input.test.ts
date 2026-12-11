import { describe, expect, it } from "vitest";
import { MAX_PLAUSIBLE_AMOUNT } from "./amount";
import { EXAMPLE_TERMS } from "../operating-terms";
import { readMajorInput } from "./input";

const read = (minorUnits: number) => ({ ok: true, minorUnits });
const refused = (messageKey: string) => ({ ok: false, messageKey });

describe("a figure somebody typed", () => {
  it("accepts a space as thousands separator and a comma as decimal mark", () => {
    expect(readMajorInput("6 000", EXAMPLE_TERMS.pegged.currency)).toEqual(read(6000));
    expect(readMajorInput("80,50", EXAMPLE_TERMS.saoPaulo.currency)).toEqual(read(8050));
    expect(readMajorInput("4,35", EXAMPLE_TERMS.saoPaulo.currency)).toEqual(read(435));
  });

  it("refuses a decimal mark in a currency with no subunit", () => {
    // Eight hundred in French, eight hundred thousand in English, and a franc
    // has no fraction: the figure is refused rather than read as either.
    for (const typed of ["800,000", "800.000", "6 000,00"]) {
      expect(readMajorInput(typed, EXAMPLE_TERMS.pegged.currency)).toEqual(
        refused("validation.amountInteger"),
      );
    }
  });

  it("refuses the forms Number accepts but nobody writes on a receipt", () => {
    for (const typed of ["1e3", "0x10", "+5", ".5", "80."]) {
      expect(readMajorInput(typed, EXAMPLE_TERMS.saoPaulo.currency)).toEqual(
        refused("validation.amountInteger"),
      );
    }
  });

  it("still refuses a negative figure as a negative figure", () => {
    expect(readMajorInput("-5", EXAMPLE_TERMS.pegged.currency)).toEqual(
      refused("validation.amountNonNegative"),
    );
  });
});

describe("what a form is handed back", () => {
  // Each of these says something different about what to retype, and a form
  // has the field to say it on.
  it("names an empty field and an implausible figure for what they are", () => {
    const currency = EXAMPLE_TERMS.pegged.currency;
    expect(readMajorInput("", currency)).toEqual(refused("validation.amountRequired"));
    expect(readMajorInput(String(MAX_PLAUSIBLE_AMOUNT + 1), currency)).toEqual(
      refused("validation.amountTooLarge"),
    );
  });
});
