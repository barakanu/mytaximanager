import IntlMessageFormat from "intl-messageformat";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import { catalogs } from "./catalogs";
import { LOCALES } from "./config";

type Tree = string | { [key: string]: Tree };

function leafEntries(value: Tree, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leafEntries(child, prefix ? `${prefix}.${key}` : key),
  );
}

type Element = ReturnType<IntlMessageFormat["getAst"]>[number];

/** The parser's element types that name something a caller supplies. */
const NAMED: Readonly<Record<number, string>> = {
  1: "argument",
  2: "number",
  3: "date",
  4: "time",
  5: "select",
  6: "plural",
  8: "tag",
};

/**
 * Every name a message asks its caller for, at any depth, with how it is
 * read: `count: plural`, `name: argument`, `link: tag`, and a select's
 * branches (`kind: select(FUEL|other)`), which the code chooses among.
 *
 * Read off the ICU parser's tree, so an argument inside a plural branch counts
 * as much as one at the top, and `{amount}` in one language against
 * `{amount, number}` in the other is a difference. A plural's branches are
 * not compared: each language has the plural forms of its own grammar.
 */
function argumentsOf(message: string): string[] {
  const found = new Set<string>();
  const walk = (elements: readonly Element[]) => {
    for (const element of elements) {
      const kind = NAMED[element.type];
      if (kind && "value" in element) {
        const branches =
          kind === "select" && "options" in element
            ? `(${Object.keys(element.options).sort().join("|")})`
            : "";
        found.add(`${element.value}: ${kind}${branches}`);
      }
      if ("options" in element) {
        for (const option of Object.values(element.options)) walk(option.value);
      }
      if ("children" in element) walk(element.children);
    }
  };
  walk(new IntlMessageFormat(message, "fr").getAst());
  return [...found].sort();
}

const reference = leafEntries(fr);
const referenceKeys = reference.map(([key]) => key);

/** A message with its arguments taken out, braces and all: the words it spells itself. */
function spelledText(message: string): string {
  let depth = 0;
  let text = "";
  for (const character of message) {
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (depth === 0) text += character;
  }
  return text;
}

describe("message catalogues", () => {
  it("loads every locale declared in config", () => {
    expect(Object.keys(catalogs).sort()).toEqual([...LOCALES].sort());
  });

  it("keeps the same keys as French, the canonical catalogue", () => {
    const englishKeys = leafEntries(en).map(([key]) => key);
    expect(englishKeys).toEqual(referenceKeys);
  });

  it("spells no number: a figure a rule decides is an argument, fed from the rule", () => {
    const spelled = [...reference, ...leafEntries(en)]
      .filter(([, message]) => /\d/.test(spelledText(message)))
      .map(([key, message]) => `${key}: ${message}`);
    expect(spelled).toEqual([]);
  });

  it("asks for the same ICU arguments as French on every key, at every depth", () => {
    const english = new Map(leafEntries(en));
    for (const [key, french] of reference) {
      expect(argumentsOf(english.get(key) ?? ""), key).toEqual(argumentsOf(french));
    }
  });

  it("reads an argument inside a branch, and how it is read", () => {
    expect(
      argumentsOf("{count, plural, one {# jour pour {name}} other {# jours pour <b>{name}</b>}}"),
    ).toEqual(["b: tag", "count: plural", "name: argument"]);
    expect(argumentsOf("{kind, select, FUEL {Carburant} other {{amount, number}}}")).toEqual([
      "amount: number",
      "kind: select(FUEL|other)",
    ]);
    expect(argumentsOf("{amount}")).not.toEqual(argumentsOf("{amount, number}"));
  });
});

/**
 * Where French typography puts a mark the typewriter did not have.
 *
 * A narrow no-break space (U+202F) before `? ! : ; %` and `»`, and after `«`:
 * with an ordinary space a colon or a question mark could wrap onto a line of
 * its own on a phone. A colon between two digits is a clock and takes none.
 * Returns each misplaced mark with a little of what precedes it.
 */
function looseMarks(message: string): string[] {
  const loose: string[] = [];
  for (const { 0: mark, index } of message.matchAll(/[?!:;%»«]/g)) {
    const before = message[index - 1] ?? "";
    const after = message[index + 1] ?? "";
    const held = mark === "«" ? after === "\u202f" : before === "\u202f";
    const clock = mark === ":" && /\d/.test(before) && /\d/.test(after);
    if (!held && !clock) loose.push(message.slice(Math.max(0, index - 12), index + 2));
  }
  return loose;
}

describe("French typography", () => {
  it("writes the apostrophe as ’, never the typewriter’s '", () => {
    const straight = reference.filter(([, message]) => message.includes("'")).map(([key]) => key);
    expect(straight).toEqual([]);
  });

  it("holds ? ! : ; % and guillemets to their word with a narrow no-break space", () => {
    const loose = reference.flatMap(([key, message]) =>
      looseMarks(message).map((excerpt) => `${key}: …${excerpt}`),
    );
    expect(loose).toEqual([]);
  });

  it("holds a separator to the fact before it, so no line starts with one", () => {
    // An ordinary space before the dot let a phone break the line there and
    // open the next with "· Fonds d’entretien", which reads as a bullet.
    const loose = reference
      .filter(([, message]) => / ·/.test(message))
      .map(([key, message]) => `${key}: ${message}`);
    expect(loose).toEqual([]);
  });

  it("tells a well-set line from a loose one, and a clock from a colon", () => {
    expect(looseMarks("Note\u202f: «\u202fAutre\u202f»\u202f? 12\u202f% à 15:05")).toEqual([]);
    expect(looseMarks("Note : oui")).toEqual(["Note : "]);
    expect(looseMarks("Pourquoi?")).toEqual(["Pourquoi?"]);
    expect(looseMarks("« Autre »")).toEqual(["« ", "« Autre »"]);
  });
});

/**
 * The copy of the last-resort screen (`apps/web/src/app/global-error.tsx`),
 * which replaces the root layout and so has no catalogue to read: the five
 * `errors.*` messages it shows, generated into
 * `messages/error-boundary/<locale>.json` from the catalogue itself so the
 * screen does not ship both whole trees. A changed message fails here with the
 * difference; `pnpm --filter @mtm/platform/i18n exec vitest run -u` rewrites the files.
 * Nobody edits them by hand.
 */
const ERROR_BOUNDARY_KEYS = ["title", "INTERNAL", "retry", "backHome", "reference"] as const;

describe("the error-boundary copy", () => {
  it.each(LOCALES)("is generated for %s from errors.*", async (locale) => {
    const { errors } = (await catalogs[locale]()).default;
    const copy = Object.fromEntries(ERROR_BOUNDARY_KEYS.map((key) => [key, errors[key]]));
    await expect(`${JSON.stringify(copy, null, 2)}\n`).toMatchFileSnapshot(
      `../../messages/error-boundary/${locale}.json`,
    );
  });
});
