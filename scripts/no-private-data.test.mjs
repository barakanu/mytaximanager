import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  collectComplaints,
  isPlaceholderAddress,
  isPlaceholderPhone,
  refusedContent,
  refusedPath,
} from "./no-private-data.mjs";

describe("refusedPath", () => {
  it("allows the committed example env", () => {
    assert.equal(refusedPath(".env.example"), null);
  });

  it("refuses real env files", () => {
    assert.match(refusedPath(".env"), /environment/);
    assert.match(refusedPath(".env.local"), /environment/);
    assert.match(refusedPath("backup.env"), /environment/);
    assert.equal(refusedPath("backup.env.example"), null);
  });

  it("refuses backups, encrypted or not", () => {
    assert.match(
      refusedPath("backups/mytaximanager-20260914T010000Z.dump.age"),
      /encrypted backup/,
    );
    assert.match(refusedPath("backups/objects/2026-09/2026-09-14/receipt.jpg.age"), /encrypted/);
  });

  it("refuses chat exports and WhatsApp attachments", () => {
    assert.match(refusedPath("inbox/_chat.txt"), /chat/);
    assert.match(refusedPath("exports/0001-PHOTO-2024-01-02.jpg"), /attachment/);
  });

  it("refuses a private data directory and messaging export folders", () => {
    assert.match(refusedPath("../mytaximanager-private/ledger.csv"), /private data directory/);
    assert.match(refusedPath("tmp/private-data/ledger.csv"), /private data directory/);
    assert.match(refusedPath("tmp/whatsapp-export/messages.txt"), /messaging export/);
  });

  it("refuses SQL dumps outside prisma migrations", () => {
    assert.match(refusedPath("backups/prod.sql"), /database dump/);
    assert.match(refusedPath("packages/database/prisma/prod.sql"), /database dump/);
    assert.equal(
      refusedPath("packages/database/prisma/migrations/20260101_init/migration.sql"),
      null,
    );
  });

  it("refuses binaries the content scan cannot read, but keeps the app icons", () => {
    assert.match(refusedPath("docs/receipt.jpg"), /binary the checker cannot read/);
    assert.match(refusedPath("docs/books.xlsx"), /binary the checker cannot read/);
    assert.match(refusedPath("tmp/id.heic"), /binary the checker cannot read/);
    assert.equal(refusedPath("apps/web/public/apple-icon.png"), null);
    assert.equal(refusedPath("apps/web/public/icons/icon-512.png"), null);
    assert.equal(refusedPath("apps/web/src/app/icon.svg"), null);
    assert.match(refusedPath("docs/screens/today.png"), /binary/);
  });
});

describe("addresses and phones", () => {
  it("accepts reserved example domains", () => {
    assert.equal(isPlaceholderAddress("ada@example.com"), true);
    assert.equal(isPlaceholderAddress("ada@fleet.local"), true);
    assert.equal(isPlaceholderAddress("ada@gmail.com"), false);
  });

  it("accepts documented example numbers only", () => {
    assert.equal(isPlaceholderPhone("+15551234567"), true);
    assert.equal(isPlaceholderPhone("+15555551234"), true);
    assert.equal(isPlaceholderPhone("+888066112233"), false);
  });

  it("accepts a placeholder however its separators fall", () => {
    assert.equal(isPlaceholderPhone("+1 555 555 0199"), true);
    assert.equal(isPlaceholderPhone("0555 12 34 56"), true);
  });

  it("catches the shapes a manager actually types", () => {
    const buffer = Buffer.from(
      ['phone: "066112233"', "call 06 611 22 33", "or +888 06 611 22 33"].join("\n"),
    );

    assert.deepEqual(refusedContent("notes.txt", buffer), [
      { line: 1, detail: "066112233 looks like a real telephone number" },
      { line: 2, detail: "06 611 22 33 looks like a real telephone number" },
      { line: 3, detail: "+888 06 611 22 33 looks like a real telephone number" },
    ]);
  });

  it("leaves decimals, date ranges and stamps alone", () => {
    const buffer = Buffer.from(
      [
        "const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;",
        '"mytaximanager-revenues-2026-09-07-2026-09-11.csv"',
        "backups/mytaximanager-20260914T010000Z.dump",
      ].join("\n"),
    );

    assert.deepEqual(refusedContent("notes.txt", buffer), []);
  });

  it("flags real addresses, phones and transfer refs in content", () => {
    const buffer = Buffer.from(
      [
        "contact: boss@gmail.com",
        "call +888066112233",
        "om:1234567890 landed",
        "safe: partner@example.com and +15555550111",
      ].join("\n"),
    );

    // Asserted as a whole rather than by substring. A `includes("gmail.com")`
    // would pass for a message that merely mentioned the host — the shape of an
    // incomplete check, which the static analysis this repository gates on
    // reports — and comparing the whole list also proves the fourth line, the
    // one with a placeholder address and a placeholder number, produced nothing.
    assert.deepEqual(refusedContent("notes.txt", buffer), [
      { line: 1, detail: "boss@gmail.com is a real address, not a placeholder" },
      { line: 2, detail: "+888066112233 looks like a real telephone number" },
      { line: 3, detail: "transfer reference: om:1234567890" },
    ]);
  });
});

describe("source files with a NUL byte in them", () => {
  it("scans them anyway, because the extension says they are text", () => {
    assert.equal(refusedContent("a.ts", Buffer.from('x\0"ada@gmail.com"')).length, 1);
  });
});

describe("merge conflict markers", () => {
  it("refuses the three markers a conflict leaves and passes a heading underline", () => {
    const left = "<<<<<<< HEAD";
    const base = "||||||| parent of 1234567 (fix: something)";
    const right = ">>>>>>> feature";
    const buffer = Buffer.from(
      ["- a line", left, "- b", base, "- c", right, "Title", "=======", ""].join("\n"),
    );
    assert.deepEqual(
      refusedContent("CHANGELOG.md", buffer).map((c) => c.line),
      [2, 4, 6],
    );
    assert.deepEqual(refusedContent("notes.md", Buffer.from("<<<<<<<< not a marker")), []);
  });
});

describe("collectComplaints", () => {
  it("reports path and content refusals together", () => {
    const files = new Map([
      [".env", Buffer.from("")],
      ["ok.ts", Buffer.from('const email = "ada@example.com";\n')],
      ["leak.ts", Buffer.from('const email = "ada@gmail.com";\n')],
    ]);

    // Whole rows, for the same reason as above: a row that merely names the
    // file is not the same as a row that says what is wrong with it.
    assert.deepEqual(
      collectComplaints([...files.keys()], (path) => files.get(path)),
      [
        ".env: an environment file — real credentials, kept outside the repository",
        "leak.ts:1: ada@gmail.com is a real address, not a placeholder",
      ],
    );
  });

  it("reads only the path of its own test, whose counter-examples are the point", () => {
    const leak = Buffer.from('const email = "ada@gmail.com";\n');
    assert.deepEqual(
      collectComplaints(["scripts/no-private-data.test.mjs", "scripts/other.test.mjs"], () => leak),
      ["scripts/other.test.mjs:1: ada@gmail.com is a real address, not a placeholder"],
    );
  });
});
