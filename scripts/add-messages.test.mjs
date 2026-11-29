import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withMessages } from "./add-messages.mjs";

const catalogues = () => ({
  fr: { fleet: { title: "Flotte", empty: "Aucune moto" } },
  en: { fleet: { title: "Fleet", empty: "No motorcycle" } },
});

describe("withMessages", () => {
  it("puts the key after its anchor, at the same place in both catalogues", () => {
    const result = withMessages(catalogues(), [
      {
        namespace: "fleet",
        after: "title",
        key: "count",
        fr: "{count} motos",
        en: "{count} bikes",
      },
    ]);
    assert.deepEqual(Object.keys(result.fr.fleet), ["title", "count", "empty"]);
    assert.deepEqual(Object.keys(result.en.fleet), ["title", "count", "empty"]);
    assert.equal(result.fr.fleet.count, "{count} motos");
    assert.equal(result.en.fleet.count, "{count} bikes");
  });

  it("appends when there is no anchor", () => {
    const result = withMessages(catalogues(), [
      { namespace: "fleet", after: null, key: "last", fr: "Dernière", en: "Last" },
    ]);
    assert.deepEqual(Object.keys(result.en.fleet), ["title", "empty", "last"]);
  });

  it("refuses an unknown namespace, a key that exists and an anchor that does not", () => {
    const entry = { namespace: "fleet", after: "title", key: "x", fr: "x", en: "x" };
    assert.throws(() => withMessages(catalogues(), [{ ...entry, namespace: "nope" }]), /unknown/);
    assert.throws(() => withMessages(catalogues(), [{ ...entry, key: "empty" }]), /already/);
    assert.throws(() => withMessages(catalogues(), [{ ...entry, after: "gone" }]), /anchor/);
  });
});
