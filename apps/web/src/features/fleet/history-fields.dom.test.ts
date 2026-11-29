import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_FLEET_SETTINGS, OPERATION, toBusinessDay } from "@mtm/domain";
import { adoptFleetTerms, fleetTermsOf } from "@/lib/fleet-terms";
import { renderInLocale } from "@/test/intl";
import { ContributorField } from "./contributor-field";
import { RecoveredBeforeBooksField } from "./recovered-before-books-field";

/**
 * What a motorcycle's form asks about its life before the books: what it had
 * paid back, only of one on the road by their first day, and who brought it,
 * offered as the sole partner's when it was bought before them.
 */

const BOOKS = toBusinessDay("2026-10-12");
const OWNER = { id: "owner", name: "Hypatia" };
const OTHER = { id: "other", name: "Al-Khwarizmi" };

function opening() {
  adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, BOOKS));
}

afterEach(() => adoptFleetTerms(fleetTermsOf(OPERATION, DEFAULT_FLEET_SETTINGS, null)));

async function recovered(enteredServiceOn: string) {
  const view = await renderInLocale(
    createElement(RecoveredBeforeBooksField, { enteredServiceOn, errors: {} }),
    "fr",
  );
  return view.container.querySelector('input[name="recoveredBeforeBooks"]');
}

async function contributor(props: Omit<Parameters<typeof ContributorField>[0], "errors">) {
  const view = await renderInLocale(
    createElement(ContributorField, { ...props, errors: {} }),
    "fr",
  );
  return view.container.querySelector<HTMLSelectElement>('select[name="contributedById"]');
}

describe("what it had paid back before the books", () => {
  it("is asked only of a motorcycle on the road before their first day", async () => {
    opening();
    expect(await recovered("2026-03-09")).not.toBeNull();
    expect(await recovered("2026-10-12")).toBeNull();
    expect(await recovered("")).toBeNull();
  });

  it("is not asked before the first day has been read", async () => {
    expect(await recovered("2026-03-09")).toBeNull();
  });
});

describe("who brought it", () => {
  it("is not asked of a fleet with no capital partner", async () => {
    opening();
    expect(await contributor({ partners: [], acquiredOn: "2026-03-02" })).toBeNull();
  });

  it("offers the sole partner a motorcycle bought before the books, and nobody otherwise", async () => {
    opening();
    expect((await contributor({ partners: [OWNER], acquiredOn: "2026-03-02" }))?.value).toBe(
      OWNER.id,
    );
    expect((await contributor({ partners: [OWNER], acquiredOn: "2026-10-15" }))?.value).toBe("");
    // Two partners: whose it was is not guessed.
    expect((await contributor({ partners: [OWNER, OTHER], acquiredOn: "2026-03-02" }))?.value).toBe(
      "",
    );
  });

  it("keeps what a correction already names, nobody included", async () => {
    opening();
    expect(
      (await contributor({ partners: [OWNER, OTHER], acquiredOn: "2026-03-02", stored: OTHER.id }))
        ?.value,
    ).toBe(OTHER.id);
    expect(
      (await contributor({ partners: [OWNER], acquiredOn: "2026-03-02", stored: null }))?.value,
    ).toBe("");
  });
});
