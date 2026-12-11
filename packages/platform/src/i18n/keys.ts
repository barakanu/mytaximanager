/**
 * Message keys, as types.
 *
 * Derived from the French catalogue, the canonical one (`catalogs.ts`), so a
 * key that is not in it does not compile. The web app has had that guarantee
 * from next-intl, typed on the same catalogue (`apps/web/global.d.ts`); the
 * services and the worker get it from `createTranslator`, typed on these.
 */

import type fr from "../../messages/fr.json";

type Catalog = typeof fr;

/** The dotted path of every message under a tree of messages. */
type LeafPath<Tree> = {
  [Key in keyof Tree & string]: Tree[Key] extends string ? Key : `${Key}.${LeafPath<Tree[Key]>}`;
}[keyof Tree & string];

/** A top-level namespace of the catalogue: `common`, `notifications`, `errors`… */
export type MessageNamespace = keyof Catalog;

/** Any message, from the root of the catalogue: `common.save`, `errors.NOT_FOUND`. */
export type MessageKey = LeafPath<Catalog>;

/** A message relative to one namespace, as a translator bound to it takes it. */
export type NamespaceKey<Namespace extends MessageNamespace> = LeafPath<Catalog[Namespace]>;

/** The keys of a tree that are values in capitals, each labelled by a message. */
type LabelledValues<Tree> = {
  [Key in keyof Tree & string]: Key extends Uppercase<Key>
    ? Tree[Key] extends string
      ? Key
      : never
    : never;
}[keyof Tree & string];

/** Whether a tree is labels and nothing else: messages under keys in capitals. */
type OnlyLabels<Tree> = [LabelledValues<Tree>] extends [never]
  ? false
  : [Exclude<keyof Tree & string, LabelledValues<Tree>>] extends [never]
    ? true
    : false;

/**
 * A namespace that labels the values of an enum: `motorcycleStatus` (`ACTIVE`,
 * `IN_REPAIR`…), `paperKind`, `auditAction`.
 *
 * One shape, `<enum>.<VALUE>`: a top-level namespace whose every key is a value
 * in capitals. A value's label nested in another namespace, or a namespace
 * that holds prose beside its values, is not one — `enumLabel` does not take
 * it, and `enum-labels.test.ts` fails on it.
 */
export type EnumNamespace = {
  [Namespace in MessageNamespace]: OnlyLabels<Catalog[Namespace]> extends true ? Namespace : never;
}[MessageNamespace];

/** The values an enum namespace labels: its keys, each in capitals. */
export type EnumValue<Namespace extends EnumNamespace> = LabelledValues<Catalog[Namespace]>;

/**
 * The label of one enum value, through a translator bound to the root of the
 * catalogue.
 *
 * The one place a key is built from a value. A call site that writes
 * `` t(`motorcycleStatus.${status}` as "motorcycleStatus.ACTIVE") `` tells the
 * compiler a key it cannot check; here the namespace must label an enum and the
 * value must be one it labels, and `enum-labels.test.ts` holds each domain enum
 * a person sees to its namespace, in every catalogue.
 *
 * `t` is next-intl's root translator (`useTranslations()`,
 * `getTranslations()`) or any function taking a key from the root.
 */
export function enumLabel<Namespace extends EnumNamespace>(
  t: (key: MessageKey) => string,
  namespace: Namespace,
  value: EnumValue<Namespace>,
): string {
  // The template's type is not narrowed through the generic namespace; the
  // two parameters above are what make it a key.
  return t(`${namespace}.${value}` as MessageKey);
}
