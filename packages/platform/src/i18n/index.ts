/**
 * Locales, message catalogues and date formats.
 *
 * Every user-visible string in the product lives under `messages/`. Nothing
 * outside this package should ever contain a sentence meant for a reader — or,
 * since `formats.ts`, spell out how a date is written: a date is as much a
 * thing the reader's language decides as a sentence is.
 */

export {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_COOKIE,
  LOCALE_LABELS,
  type Locale,
  isSupportedLocale,
  localeFromAcceptLanguage,
  toSupportedLocale,
} from "./config";
export { loadMessages, resetMessageCacheForTests } from "./catalogs";
export { DATE_TIME_FORMATS, type DateTimeFormatName, type DateTimeFormats } from "./formats";
export {
  type EnumNamespace,
  type EnumValue,
  type MessageKey,
  type MessageNamespace,
  type NamespaceKey,
  enumLabel,
} from "./keys";
export { createTranslator } from "./translate";
