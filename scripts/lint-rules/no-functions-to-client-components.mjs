/**
 * A server component must not hand a function to a client component.
 *
 * Props cross that boundary serialised, and a function has no serialised form:
 * React refuses the whole render, so the page is an error screen for everyone
 * who opens it. Types cannot see it and neither can a unit test — only the
 * production bundle fails, which is how two screens shipped broken. This rule
 * makes it a lint error instead.
 *
 * Reported: in a module that can only run on the server, a prop given to a
 * component imported from a `"use client"` module, when the prop's value — as
 * written in this file — is or contains a function. Children are a prop too:
 * a render prop written between the tags (`<List>{(row) => …}</List>`) fails
 * the same way. A server action is the one function that may cross, and is
 * recognised by its `"use server"` directive or by being imported rather than
 * written here.
 *
 * A module can only run on the server when it has no `"use client"` directive
 * and either imports one of the server's own modules or declares an async
 * component. A module with neither mark may be rendered from either side, and
 * is left alone rather than guessed at.
 *
 * Options: `{ alias: { "@/": "/…/apps/web/src/" } }` — import prefixes and the
 * directory each stands for.
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

const SERVER_ONLY_MODULES = new Set([
  "server-only",
  "next-intl/server",
  "next/headers",
  "next/cache",
  "next/server",
]);

const RESOLVED_SUFFIXES = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"];

/**
 * Comments, then the directive: what a client module starts with.
 *
 * A block comment is spelled out character by character — anything that is not
 * a star, or a star that does not close the comment — rather than as a lazy
 * `[\s\S]*?`. Written lazily, a run of adjacent block comments can be divided
 * between the alternatives in exponentially many ways, so a file whose header
 * is long enough stops being slow to lint and becomes impossible: every lint
 * run reads this rule over every module the application imports. Each
 * character here has exactly one way to match, so there is nothing to
 * backtrack over.
 */
const USE_CLIENT = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*\n)*["']use client["']/;

/** How far a prop's value is followed through object and array literals. */
const MAXIMUM_DEPTH = 4;

/**
 * Whether each module read so far is a client module, by path, with a digest
 * of the bytes that decision was taken on. Every server module of the
 * application imports the same few dozen shared components, and a lint run
 * used to read each of them once per importer; an editor's long-lived lint
 * server reads a file again only once its contents have changed. One read,
 * not a `stat` then a `read` — CodeQL flags that race (js/file-system-race).
 */
const clientModules = new Map();

function isClientModule(path) {
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch {
    return false;
  }
  const fingerprint = createHash("sha256").update(source).digest("hex");
  const known = clientModules.get(path);
  if (known?.fingerprint === fingerprint) return known.client;
  const client = USE_CLIENT.test(source);
  clientModules.set(path, { fingerprint, client });
  return client;
}

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function resolveImport(source, fromFile, alias) {
  const prefix = Object.keys(alias).find((candidate) => source.startsWith(candidate));
  const base = prefix
    ? resolve(alias[prefix], source.slice(prefix.length))
    : source.startsWith(".")
      ? resolve(dirname(fromFile), source)
      : null;
  if (!base) return null;
  return RESOLVED_SUFFIXES.map((suffix) => base + suffix).find(isFile) ?? null;
}

function hasDirective(body, directive) {
  return body.some(
    (statement) => statement.type === "ExpressionStatement" && statement.directive === directive,
  );
}

function isFunction(node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

function isServerAction(node) {
  return node.body.type === "BlockStatement" && hasDirective(node.body.body, "use server");
}

function isAsyncComponent(node) {
  const declaration =
    node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration"
      ? node.declaration
      : node;
  if (declaration?.type !== "FunctionDeclaration" || !declaration.async) return false;
  // A default export may be anonymous; a named component starts with a capital.
  return declaration.id ? /^[A-Z]/.test(declaration.id.name) : true;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "A server component must not pass a function to a client component.",
    },
    schema: [
      {
        type: "object",
        properties: { alias: { type: "object", additionalProperties: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      functionProp:
        "`{{prop}}` hands a function to <{{component}}>, a client component, from a server " +
        "component: the page fails to render. Make this module a client component, or pass " +
        "data and elements instead.",
    },
  },

  create(context) {
    const alias = context.options[0]?.alias ?? {};
    const { sourceCode } = context;
    const program = sourceCode.ast;

    if (hasDirective(program.body, "use client")) return {};
    const runsOnServerOnly = program.body.some(
      (node) =>
        (node.type === "ImportDeclaration" &&
          node.importKind !== "type" &&
          SERVER_ONLY_MODULES.has(node.source.value)) ||
        isAsyncComponent(node),
    );
    if (!runsOnServerOnly) return {};

    /** The local name of every component imported from a client module. */
    const clientComponents = new Set();
    for (const node of program.body) {
      if (node.type !== "ImportDeclaration" || node.importKind === "type") continue;
      const path = resolveImport(node.source.value, context.filename, alias);
      if (!path || !isClientModule(path)) continue;
      for (const specifier of node.specifiers) {
        if (specifier.importKind !== "type") clientComponents.add(specifier.local.name);
      }
    }
    if (clientComponents.size === 0) return {};

    /** What a name was given in this file, or null when it came from elsewhere. */
    function writtenHere(identifier) {
      let scope = sourceCode.getScope(identifier);
      while (scope) {
        const variable = scope.set.get(identifier.name);
        if (variable) {
          const definition = variable.defs[0];
          if (definition?.type === "FunctionName") return definition.node;
          if (definition?.type === "Variable") return definition.node.init;
          return null;
        }
        scope = scope.upper;
      }
      return null;
    }

    function carriesFunction(node, depth = 0) {
      if (!node || depth > MAXIMUM_DEPTH) return false;
      if (isFunction(node)) return !isServerAction(node);
      switch (node.type) {
        case "Identifier":
          return carriesFunction(writtenHere(node), depth + 1);
        case "ArrayExpression":
          return node.elements.some((element) => carriesFunction(element, depth + 1));
        case "ObjectExpression":
          return node.properties.some((property) =>
            carriesFunction(
              property.type === "SpreadElement" ? property.argument : property.value,
              depth + 1,
            ),
          );
        case "SpreadElement":
          return carriesFunction(node.argument, depth + 1);
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "TSNonNullExpression":
          return carriesFunction(node.expression, depth + 1);
        default:
          return false;
      }
    }

    /** The client component an element renders, or null for anything else. */
    function clientComponentOf(opening) {
      if (opening.name.type !== "JSXIdentifier") return null;
      return clientComponents.has(opening.name.name) ? opening.name.name : null;
    }

    return {
      JSXOpeningElement(element) {
        const component = clientComponentOf(element);
        if (!component) return;
        for (const attribute of element.attributes) {
          if (attribute.type !== "JSXAttribute") continue;
          if (attribute.value?.type !== "JSXExpressionContainer") continue;
          if (!carriesFunction(attribute.value.expression)) continue;
          context.report({
            node: attribute,
            messageId: "functionProp",
            data: { prop: sourceCode.getText(attribute.name), component },
          });
        }
      },
      JSXElement(element) {
        const component = clientComponentOf(element.openingElement);
        if (!component) return;
        for (const child of element.children) {
          if (child.type !== "JSXExpressionContainer") continue;
          if (!carriesFunction(child.expression)) continue;
          context.report({
            node: child,
            messageId: "functionProp",
            data: { prop: "children", component },
          });
        }
      },
    };
  },
};
