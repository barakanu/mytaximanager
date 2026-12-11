import { describe, expect, it } from "vitest";
import { LOG_ENTRY_KINDS } from "./logbook";

/**
 * The order the form and the filter offer.
 *
 * The database's CHECK agrees on the members, and that agreement is proven
 * beside the schema. This pins the order those screens show, which the CHECK
 * does not: an incident, then a repair, a word with a driver, the office, and
 * anything else last.
 */
describe("the kinds of log entry", () => {
  it("are offered as an incident, then maintenance, a driver, the office, then anything else", () => {
    expect(LOG_ENTRY_KINDS).toEqual(["INCIDENT", "MAINTENANCE", "DRIVER", "ADMIN", "GENERAL"]);
  });
});
