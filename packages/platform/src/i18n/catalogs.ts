/**
 * Message catalogues, one loader per locale.
 *
 * The French JSON is the canonical shape: TypeScript requires every other
 * catalogue to declare the same keys. The unit test also rejects extra keys
 * and mismatched ICU placeholders, so a translation cannot silently drift.
 *
 * Loaded catalogues stay in process memory: the worker and reminder paths call
 * `createTranslator` many times per job, and re-parsing some 70 KB of JSON
 * each time is wasted work.
 */

import type fr from "../../messages/fr.json";
import type { Locale } from "./config";

export const catalogs = {
  fr: () => import("../../messages/fr.json"),
  en: () => import("../../messages/en.json"),
} satisfies Record<Locale, () => Promise<{ default: typeof fr }>>;

const loaded = new Map<Locale, typeof fr>();

export async function loadMessages(locale: Locale): Promise<typeof fr> {
  const cached = loaded.get(locale);
  if (cached) return cached;
  const messages = (await catalogs[locale]()).default;
  loaded.set(locale, messages);
  return messages;
}

/** Test helper: drop cached catalogues so suites can re-import. */
export function resetMessageCacheForTests(): void {
  loaded.clear();
}
