import { describe, expect, it } from "vitest";
import { securityTxt, securityTxtExpiry } from "./security-txt";

/** The field of that name, as the file gives it. */
function field(body: string, name: string): string | undefined {
  return body
    .split("\n")
    .find((line) => line.startsWith(`${name}: `))
    ?.slice(name.length + 2);
}

const NOW = new Date("2026-12-11T15:30:00.000Z");
const DAY_MS = 86_400_000;

describe("securityTxt", () => {
  const body = securityTxt({
    appUrl: "https://fleet.example.com/some/path",
    contact: " mailto:security@fleet.example ",
    now: NOW,
  });

  it("names the deployment's contact and its own address", () => {
    expect(field(body, "Contact")).toBe("mailto:security@fleet.example");
    expect(field(body, "Canonical")).toBe("https://fleet.example.com/.well-known/security.txt");
    expect(field(body, "Preferred-Languages")).toBe("en, fr");
  });

  it("points Policy at the software's SECURITY.md, not at a page the deployment does not serve", () => {
    expect(field(body, "Policy")).toBe(
      "https://github.com/barakanu/mytaximanager/blob/main/SECURITY.md",
    );
    expect(body).not.toContain("fleet.example.com/SECURITY.md");
  });

  it("expires in the future and less than a year ahead, whenever it is read", () => {
    for (const now of [
      NOW,
      new Date("2027-12-31T23:59:59.999Z"),
      new Date("2028-02-29T00:00:00Z"),
    ]) {
      const expires = new Date(
        field(securityTxt({ appUrl: undefined, contact: undefined, now }), "Expires")!,
      );
      const oneYearAhead = new Date(now);
      oneYearAhead.setUTCFullYear(oneYearAhead.getUTCFullYear() + 1);
      expect(expires.getTime()).toBeGreaterThan(now.getTime() + 360 * DAY_MS);
      expect(expires.getTime()).toBeLessThan(oneYearAhead.getTime());
    }
  });

  it("gives every read of one day the same instant, written as RFC 3339", () => {
    const morning = securityTxtExpiry(new Date("2026-12-11T00:00:00.000Z"));
    const evening = securityTxtExpiry(new Date("2026-12-11T23:59:59.999Z"));
    expect(morning).toEqual(evening);
    expect(field(body, "Expires")).toBe("2027-12-10T00:00:00.000Z");
  });

  it("falls back to placeholders a deployment refuses to start with", () => {
    const bare = securityTxt({ appUrl: "not a url", contact: "  ", now: NOW });
    expect(field(bare, "Contact")).toBe("mailto:security-reports@example.com");
    expect(field(bare, "Canonical")).toBe("https://www.example.com/.well-known/security.txt");
  });
});
