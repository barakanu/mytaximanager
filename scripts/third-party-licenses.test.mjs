import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { licenceFilesIn, packagesOf, render, reportFrom } from "./third-party-licenses.mjs";

describe("reportFrom", () => {
  it("reads pnpm's report", () => {
    assert.deepEqual(reportFrom('{"MIT":[]}'), { MIT: [] });
  });

  it("answers null when the pipeline's left side wrote nothing, or something else", () => {
    assert.equal(reportFrom(""), null);
    assert.equal(reportFrom("ERR_PNPM_NO_LOCKFILE"), null);
    assert.equal(reportFrom("[]"), null);
    assert.equal(reportFrom("null"), null);
  });
});

describe("licenceFilesIn", () => {
  it("keeps the files that carry a package's terms, however they are spelled", () => {
    assert.deepEqual(
      licenceFilesIn([
        "index.js",
        "package.json",
        "README.md",
        "NOTICE",
        "LICENSE",
        "LICENCE.md",
        "license-MIT.txt",
        "COPYING",
        "CopyrightNotice.txt",
        "THIRD-PARTY-NOTICES.md",
      ]),
      [
        "COPYING",
        "CopyrightNotice.txt",
        "LICENCE.md",
        "LICENSE",
        "license-MIT.txt",
        "NOTICE",
        "THIRD-PARTY-NOTICES.md",
      ],
    );
  });

  it("leaves a source file that merely starts with the word", () => {
    assert.deepEqual(
      licenceFilesIn(["licenses.js", "license.json", "noticeboard.md", "copying-files.js"]),
      [],
    );
  });
});

describe("packagesOf", () => {
  it("gives every installed copy a row, sorted by name then version", () => {
    const report = {
      MIT: [
        { name: "zed", versions: ["1.0.0"], paths: ["/m/zed"], license: "MIT" },
        {
          name: "array",
          versions: ["2.0.0", "3.0.4"],
          paths: ["/m/array@2", "/m/array@3"],
          license: "MIT",
          homepage: "https://example.com/array",
        },
      ],
      ISC: [{ name: "mid", versions: ["0.1.0"], paths: ["/m/mid"], license: "ISC" }],
    };

    assert.deepEqual(packagesOf(report), [
      {
        name: "array",
        version: "2.0.0",
        licence: "MIT",
        homepage: "https://example.com/array",
        path: "/m/array@2",
      },
      {
        name: "array",
        version: "3.0.4",
        licence: "MIT",
        homepage: "https://example.com/array",
        path: "/m/array@3",
      },
      { name: "mid", version: "0.1.0", licence: "ISC", homepage: "", path: "/m/mid" },
      { name: "zed", version: "1.0.0", licence: "MIT", homepage: "", path: "/m/zed" },
    ]);
  });
});

describe("render", () => {
  const packages = [
    {
      name: "one",
      version: "1.0.0",
      licence: "MIT",
      homepage: "https://example.com/one",
      path: "a",
    },
    { name: "two", version: "2.0.0", licence: "Apache-2.0", homepage: "", path: "b" },
    { name: "none", version: "0.0.1", licence: "MIT", homepage: "", path: "c" },
  ];
  const files = {
    a: [{ name: "LICENSE", text: "MIT text\n\n" }],
    b: [
      { name: "LICENSE", text: "Apache text" },
      { name: "NOTICE", text: "Notice text" },
    ],
    c: [],
  };
  const text = render(packages, (path) => files[path]);
  const rule = "=".repeat(78);

  it("prints a package's name, version, licence and text", () => {
    assert.ok(
      text.includes(
        `${rule}\none 1.0.0\nLicence: MIT\nhttps://example.com/one\n${rule}\n\nMIT text\n`,
      ),
    );
  });

  it("names each file when a package ships several", () => {
    assert.ok(
      text.includes(
        `${rule}\ntwo 2.0.0\nLicence: Apache-2.0\n${rule}\n\n[LICENSE]\n\nApache text\n\n[NOTICE]\n\nNotice text\n`,
      ),
    );
  });

  it("still lists a package that ships no licence file", () => {
    assert.ok(
      text.includes(
        `${rule}\nnone 0.0.1\nLicence: MIT\n${rule}\n\nThe package ships no licence file; the licence above is the one its manifest declares.\n`,
      ),
    );
  });
});
