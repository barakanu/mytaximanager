import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import rule from "./no-functions-to-client-components.mjs";
import { ruleTester } from "./rule-tester.mjs";

// A small application on disk: the rule reads the imported module to learn
// which side of the boundary it is on.
const root = mkdtempSync(join(tmpdir(), "mtm-lint-rule-"));
const source = join(root, "src");
mkdirSync(join(source, "ui"), { recursive: true });
writeFileSync(
  join(source, "ui/field.tsx"),
  '/** Form controls. */\n"use client";\nexport function LabelledField() { return null; }\n',
);
writeFileSync(join(source, "ui/table.tsx"), "export function DataTable() { return null; }\n");
// A header of adjacent comments before the directive: the shape the rule reads
// past to find `"use client"`, and the one it used to read past slowly.
writeFileSync(
  join(source, "ui/banner.tsx"),
  '/* one */ /* two */ /* three */\n// and a line comment\n"use client";\n' +
    "export function Banner() { return null; }\n",
);
after(() => rmSync(root, { recursive: true, force: true }));

const tester = ruleTester({ jsx: true });

const options = [{ alias: { "@/": `${source}/` } }];
const page = join(source, "page.tsx");
const serverPage = (body) => `
  import { getTranslations } from "next-intl/server";
  import { LabelledField } from "@/ui/field";
  import { DataTable } from "./ui/table";
  import { saveExpense } from "./actions";
  export default async function Page() {
    const t = await getTranslations();
    ${body}
  }
`;
const refused = (prop) => [
  { messageId: "functionProp", data: { prop, component: "LabelledField" } },
];

tester.run("no-functions-to-client-components", rule, {
  valid: [
    {
      name: "data and elements cross the boundary",
      code: serverPage(`return <LabelledField label={t("search")} hint={<b>x</b>} count={3} />;`),
    },
    {
      name: "elements and data between the tags cross the boundary",
      code: serverPage(`return <LabelledField>{t("search")}<b>{3}</b></LabelledField>;`),
    },
    {
      name: "a render prop between the tags of a server component stays on the server",
      code: serverPage(`return <DataTable>{(row) => row.id}</DataTable>;`),
    },
    {
      name: "a function handed to a server component stays on the server",
      code: serverPage(`return <DataTable columns={[{ cell: (row) => row.id }]} />;`),
    },
    {
      name: "an imported server action may cross",
      code: serverPage(`return <LabelledField action={saveExpense} />;`),
    },
    {
      name: "an inline server action may cross",
      code: serverPage(`
        async function save() { "use server"; }
        return <LabelledField action={save} />;
      `),
    },
    {
      name: "a client module passes whatever it likes",
      code: `
        "use client";
        import { LabelledField } from "@/ui/field";
        export function Search() { return <LabelledField render={() => null} />; }
      `,
    },
    {
      name: "a module that could run on either side is not guessed at",
      code: `
        import { LabelledField } from "@/ui/field";
        export function Search() { return <LabelledField render={() => null} />; }
      `,
    },
  ].map((test) => ({ ...test, options, filename: page })),

  invalid: [
    {
      name: "the search form that took two screens down",
      code: serverPage(
        `return <LabelledField label={t("search")} render={(control) => <input {...control} />} />;`,
      ),
      errors: refused("render"),
    },
    {
      name: "a render prop written between the tags",
      code: serverPage(
        `return <LabelledField>{(control) => <input {...control} />}</LabelledField>;`,
      ),
      errors: refused("children"),
    },
    {
      name: "a function written elsewhere in the file, placed as a child",
      code: serverPage(`
        const control = () => null;
        return <LabelledField>{control}</LabelledField>;
      `),
      errors: refused("children"),
    },
    {
      name: "a function written elsewhere in the file",
      code: serverPage(`
        const control = () => null;
        return <LabelledField render={control} />;
      `),
      errors: refused("render"),
    },
    {
      name: "a function inside a list of objects",
      code: serverPage(`
        const columns = [{ key: "date", cell: (row) => row.date }] as const;
        return <LabelledField columns={columns} />;
      `),
      errors: refused("columns"),
    },
    {
      name: "an async component with no server import is still a server component",
      code: `
        import { LabelledField } from "./ui/field";
        export async function Search() { return <LabelledField render={() => null} />; }
      `,
      errors: refused("render"),
    },
    {
      name: "a module whose header is comments is still read as a client module",
      code: `
        import { Banner } from "./ui/banner";
        export async function Search() { return <Banner render={() => null} />; }
      `,
      errors: [{ messageId: "functionProp", data: { prop: "render", component: "Banner" } }],
    },
  ].map((test) => ({ ...test, options, filename: page })),
});

// Each module is read once and remembered; an editor's lint server keeps the
// rule loaded while files change under it, so a changed module is read again.
// The two cases run in this order, and each writes the module before it is
// linted: the first reading is remembered, the second must replace it.
const toggle = join(source, "ui/toggle.tsx");
const toggled = serverPage(`return <Toggle render={() => null} />;`).replace(
  'import { DataTable } from "./ui/table";',
  'import { Toggle } from "./ui/toggle";',
);

tester.run("no-functions-to-client-components, across edits", rule, {
  valid: [
    {
      name: "reads a module as it stands",
      code: toggled,
      options,
      filename: page,
      before() {
        writeFileSync(toggle, "export function Toggle() { return null; }\n");
        utimesSync(toggle, 1, 1);
      },
    },
  ],
  invalid: [
    {
      name: "reads it again once it has changed",
      code: toggled,
      options,
      filename: page,
      before() {
        writeFileSync(toggle, '"use client";\nexport function Toggle() { return null; }\n');
        utimesSync(toggle, 2, 2);
      },
      errors: [{ messageId: "functionProp", data: { prop: "render", component: "Toggle" } }],
    },
  ],
});
