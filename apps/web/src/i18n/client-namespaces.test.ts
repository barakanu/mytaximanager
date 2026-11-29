import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import fr from "@mtm/platform/i18n/messages/fr.json";
import { CLIENT_NAMESPACES, clientMessages } from "./client-namespaces";

/**
 * Which namespaces the browser must receive, read from the source.
 *
 * The provider in the root layout sends `CLIENT_NAMESPACES` and nothing else,
 * so a client component that reads a namespace left out of it renders a raw
 * key — on a phone, in production, with no error anywhere a developer looks.
 * This reads what the browser can run and fails first.
 *
 * What the browser runs is every module marked `"use client"` and everything
 * such a module imports: a shared component with no directive, imported by a
 * client form, is rendered there too. What such a module reads is:
 *
 * - a namespace it binds, `useTranslations("sync")`;
 * - the namespace of a key it names in full, `"expense.one"`, or builds on a
 *   namespace, `` `ledgerKind.${kind}` ``;
 * - the namespace of an enum it labels, `enumLabel(t, "paperKind", kind)`, or
 *   hands a select to label, `<EnumSelect namespace="paperKind" …>`.
 *
 * And a form renders the refusal it is answered with, whatever namespace that
 * key comes from, so the namespaces a server answer can carry are read too:
 * every key named in full in the domain, the services and the offline queue's
 * package, and in the server actions and API routes of this application with
 * the modules they import.
 *
 * The reading is textual and generous — a key named in a comment of a client
 * module counts — because a namespace sent for nothing costs bytes and one
 * missing costs a screen.
 */

const WEB_SOURCE = fileURLToPath(new URL("../", import.meta.url));
const REPOSITORY = resolve(WEB_SOURCE, "../../..");

/** Everything that answers a form: the modules its refusals are written in. */
const ANSWERING_PACKAGES = [
  "packages/domain/src",
  "packages/services/src",
  "packages/domain/src/offline",
];
const ANSWERING_ROUTES = ["app/actions", "app/api"];

const NAMESPACES = new Set(Object.keys(fr));

function sourcesUnder(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) sourcesUnder(path, found);
    else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.") &&
      !entry.name.endsWith(".d.ts")
    ) {
      found.push(path);
    }
  }
  return found;
}

/** Whether a dotted path names a message of the French catalogue. */
function isMessage(path: string): boolean {
  let tree: unknown = fr;
  for (const part of path.split(".")) {
    if (tree === null || typeof tree !== "object" || !(part in tree)) return false;
    tree = (tree as Record<string, unknown>)[part];
  }
  return typeof tree === "string";
}

/** The namespaces of the keys a source names in full. */
function namedKeyNamespaces(source: string): string[] {
  return [...source.matchAll(/["'`]([a-zA-Z]+)\.([\w.]+)["'`]/g)]
    .filter(([, namespace, rest]) => isMessage(`${namespace}.${rest}`))
    .map(([, namespace]) => namespace ?? "");
}

/** The namespaces a module of the browser's reads, by any of the three ways above. */
function readNamespaces(source: string): string[] {
  const first = (path: string | undefined) => path?.split(".")[0] ?? "";
  return [
    ...[...source.matchAll(/\buseTranslations\(\s*["']([\w.]+)["']/g)].map(([, path]) =>
      first(path),
    ),
    ...namedKeyNamespaces(source),
    ...[...source.matchAll(/`([a-zA-Z]+)\.\$\{/g)].map(([, namespace]) => namespace ?? ""),
    ...[...source.matchAll(/\benumLabel\(\s*\w+\s*,\s*["']([\w.]+)["']/g)].map(([, path]) =>
      first(path),
    ),
    ...[...source.matchAll(/\bnamespace=["']([\w.]+)["']/g)].map(([, path]) => first(path)),
  ].filter((namespace) => NAMESPACES.has(namespace));
}

const files = sourcesUnder(WEB_SOURCE);
const known = new Set(files);
const sources = new Map(files.map((file) => [file, readFileSync(file, "utf8")]));

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(WEB_SOURCE, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  if (base === null) return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  return candidates.find((candidate) => known.has(candidate)) ?? null;
}

/** `roots` and every module of this application they import, directly or not. */
function importedFrom(roots: readonly string[]): Set<string> {
  const reached = new Set<string>();
  const pending = [...roots];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (reached.has(file)) continue;
    reached.add(file);
    for (const [, specifier] of (sources.get(file) ?? "").matchAll(
      /\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g,
    )) {
      const imported = resolveImport(file, specifier ?? "");
      if (imported) pending.push(imported);
    }
  }
  return reached;
}

/** Whether the module opens with the client directive, after any comment. */
function isClientModule(source: string): boolean {
  // Character by character for the block comment — same shape as the lint
  // rule's `USE_CLIENT` — so a run of adjacent `/*…*/` headers cannot be
  // divided between alternatives in exponentially many ways (js/redos).
  return /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*\n)*["']use client["']/.test(source);
}

const browserModules = importedFrom(
  files.filter((file) => isClientModule(sources.get(file) ?? "")),
);
const answeringModules = importedFrom(
  files.filter((file) =>
    ANSWERING_ROUTES.some((route) => file.startsWith(join(WEB_SOURCE, route))),
  ),
);

/** Each namespace the browser reads, with the first module found reading it. */
function namespacesTheBrowserReads(): Map<string, string> {
  const readers = new Map<string, string>();
  const note = (namespaces: readonly string[], reader: string) => {
    for (const namespace of namespaces) if (!readers.has(namespace)) readers.set(namespace, reader);
  };
  for (const file of browserModules) {
    note(readNamespaces(sources.get(file) ?? ""), relative(REPOSITORY, file));
  }
  for (const file of answeringModules) {
    note(namedKeyNamespaces(sources.get(file) ?? ""), relative(REPOSITORY, file));
  }
  for (const directory of ANSWERING_PACKAGES) {
    for (const file of sourcesUnder(join(REPOSITORY, directory))) {
      note(namedKeyNamespaces(readFileSync(file, "utf8")), relative(REPOSITORY, file));
    }
  }
  return readers;
}

describe("the namespaces sent to the browser", () => {
  const read = namespacesTheBrowserReads();
  const sent = new Set<string>(CLIENT_NAMESPACES);

  it("include every namespace a client module or a server answer reads", () => {
    const missing = [...read].filter(([namespace]) => !sent.has(namespace));
    expect(missing.map(([namespace, reader]) => `${namespace} (read by ${reader})`)).toEqual([]);
  });

  it("include nothing the browser never reads", () => {
    expect([...sent].filter((namespace) => !read.has(namespace))).toEqual([]);
  });

  it("are picked out of the catalogue whole, and nothing else is", () => {
    const picked = clientMessages(fr);
    expect(Object.keys(picked).sort()).toEqual([...CLIENT_NAMESPACES].sort());
    for (const namespace of CLIENT_NAMESPACES) expect(picked[namespace]).toBe(fr[namespace]);
  });

  it("find the modules the browser runs through their imports, not only by directive", () => {
    const shared = join(WEB_SOURCE, "components/ui/form-alert.tsx");
    expect(isClientModule(sources.get(shared) ?? "")).toBe(false);
    expect(browserModules.has(shared)).toBe(true);
  });
});
