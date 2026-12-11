import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import { type MessageKey, enumLabel } from "./keys";

/** A root translator over the French catalogue, as next-intl's would be. */
function frenchRoot(key: MessageKey): string {
  return key
    .split(".")
    .reduce<unknown>((tree, part) => (tree as Record<string, unknown>)[part], fr) as string;
}

describe("enumLabel", () => {
  it("reads a value's label from its enum namespace", () => {
    expect(enumLabel(frenchRoot, "standDownReason", "PAPERS")).toBe(fr.standDownReason.PAPERS);
    expect(enumLabel(frenchRoot, "paperKind", "INSURANCE")).toBe(fr.paperKind.INSURANCE);
  });

  it("builds the key the root translator is asked for, and nothing else", () => {
    const asked: string[] = [];
    const recording = (key: MessageKey) => {
      asked.push(key);
      return key;
    };
    enumLabel(recording, "role", "MANAGER_PARTNER");
    expect(asked).toEqual(["role.MANAGER_PARTNER"]);
  });

  it("refuses at compile time a namespace of prose or a value its enum does not have", () => {
    const echo = (key: MessageKey) => key;
    // @ts-expect-error — `nav` labels no enum: none of its keys is in capitals.
    enumLabel(echo, "nav", "today");
    // @ts-expect-error — `errors` holds its codes beside prose, so it is no enum's labels.
    enumLabel(echo, "errors", "CONFLICT");
    // @ts-expect-error — no such motorcycle status.
    enumLabel(echo, "motorcycleStatus", "FLYING");
  });
});
