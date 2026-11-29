/**
 * Catalogue-backed translator with no Next.js dependency.
 *
 * The web app still uses `next-intl` for React trees. Workers, reminders and
 * any other Node process compose the same messages through this helper so
 * `@mtm/services` does not import `next-intl/server`.
 */

import { IntlMessageFormat } from "intl-messageformat";
import { loadMessages } from "./catalogs";
import type { Locale } from "./config";
import type { MessageNamespace, NamespaceKey } from "./keys";

type MessageValues = Record<string, string | number | boolean | Date | null | undefined>;

/**
 * Messages already parsed, by locale and text. Parsing is the costly part of
 * formatting, and a digest or a batch of reminders formats the same few
 * messages once per person; the catalogue is finite, so the cache is too.
 */
const compiled = new Map<string, IntlMessageFormat>();

function compile(message: string, locale: Locale): IntlMessageFormat {
  const key = `${locale}\u0000${message}`;
  let format = compiled.get(key);
  if (!format) {
    format = new IntlMessageFormat(message, locale);
    compiled.set(key, format);
  }
  return format;
}

function leaf(tree: unknown, path: string): string {
  let current: unknown = tree;
  for (const part of path.split(".")) {
    if (current == null || typeof current !== "object" || !(part in current)) {
      throw new Error(`Missing message at "${path}"`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "string") {
    throw new Error(`Message "${path}" is not a string`);
  }
  return current;
}

/**
 * Returns a `t(key, values?)` function scoped to one catalogue namespace.
 *
 * Keys are relative to that namespace (`missingEntryTitle`, not
 * `notifications.missingEntryTitle`) and typed on it: a key the French
 * catalogue does not hold under that namespace does not compile. ICU plurals
 * and placeholders match the catalogues in `messages/`.
 */
export async function createTranslator<Namespace extends MessageNamespace>(
  locale: Locale,
  namespace: Namespace,
): Promise<(key: NamespaceKey<Namespace>, values?: MessageValues) => string> {
  const catalog = await loadMessages(locale);
  const tree = catalog[namespace];

  return (key, values) => {
    const message = leaf(tree, key);
    const formatted = compile(message, locale).format(values);
    if (typeof formatted === "string") return formatted;
    if (Array.isArray(formatted)) return formatted.map(String).join("");
    return String(formatted ?? "");
  };
}
