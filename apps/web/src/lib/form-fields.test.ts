import { describe, expect, it } from "vitest";
import { amounts, checked, every, integer, raw, text } from "./form-fields";

/** The operation's currencies, pegged to a foreign one or to none. */
function terms(pegged: boolean) {
  return {
    operating: { code: "XOF", minorUnitExponent: 0 },
    foreign: pegged ? { code: "EUR", minorUnitExponent: 2 } : null,
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("field readers", () => {
  it("trims text and reads an empty field as nothing", () => {
    expect(text(form({ name: "  Curie  " }), "name")).toBe("Curie");
    expect(text(form({ name: "   " }), "name")).toBeNull();
    expect(text(form({}), "name")).toBeNull();
  });

  it("keeps a password exactly as typed, spaces and all", () => {
    expect(raw(form({ password: " secret " }), "password")).toBe(" secret ");
    expect(raw(form({}), "password")).toBe("");
  });

  it("reads a whole number, and nothing for what is not one", () => {
    expect(integer(form({ number: "12" }), "number")).toBe(12);
    expect(integer(form({ number: "twelve" }), "number")).toBeNull();
    expect(integer(form({}), "number")).toBeNull();
  });

  it("reads every value of a repeated field, blanks left out", () => {
    const data = new FormData();
    for (const value of [" a ", "", "b"]) data.append("closeTaskId", value);
    expect(every(data, "closeTaskId")).toEqual(["a", "b"]);
    expect(every(data, "absent")).toEqual([]);
  });

  it("reads a ticked checkbox only when the browser sent `on`", () => {
    expect(checked(form({ confirm: "on" }), "confirm")).toBe(true);
    expect(checked(form({ confirm: "yes" }), "confirm")).toBe(false);
    expect(checked(form({}), "confirm")).toBe(false);
  });
});

describe("amounts", () => {
  it("reads major units into minor units, each in its own currency", async () => {
    const read = await amounts(
      form({ amount: "6 000", foreignAmount: "77,50" }),
      { amount: "operating", foreignAmount: "foreign", foreignFees: "foreign" },
      terms(true),
    );
    expect(read).toEqual({ values: { amount: 6000, foreignAmount: 7750, foreignFees: null } });
  });

  it("names why each figure that is not one is refused, beside its own field", async () => {
    const read = await amounts(
      form({ amount: "six", foreignAmount: "1.234" }),
      { amount: "operating", foreignAmount: "foreign" },
      terms(true),
    );
    expect(read).toEqual({
      refusal: {
        fieldErrors: {
          amount: "validation.amountInteger",
          foreignAmount: "validation.amountInteger",
        },
      },
    });
  });

  it("reads a foreign amount as nothing when the operation is pegged to nothing", async () => {
    const read = await amounts(
      form({ foreignAmount: "77" }),
      { foreignAmount: "foreign" },
      terms(false),
    );
    expect(read).toEqual({ values: { foreignAmount: null } });
  });
});
