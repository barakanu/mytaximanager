# Add a message key

Add the key you were given to both catalogues, in the same order, with the same
ICU arguments.

Catalogues: `packages/platform/messages/fr.json` (canonical) and
`packages/platform/messages/en.json`.

The rules the test enforces (`packages/platform/src/i18n/catalogs.test.ts`) — breaking
any of them fails `pnpm check`:

1. **Both catalogues, same keys, same order.** `fr.json` is the canonical
   shape; TypeScript derives the type from it, and the test rejects an extra
   key in `en.json` as loudly as a missing one.
2. **Same ICU placeholders on both sides.** `{count}` in one and `{total}` in
   the other is a silent mistranslation at runtime; the test refuses it.
3. **French is the default locale**, so `fr.json` is what most readers actually
   get. Write it first and write it properly — `en.json` is the translation.

To insert into both files at the same position without editing two large JSON
files by hand, describe the keys and pipe them to `pnpm i18n:add`
(`scripts/add-messages.mjs`); `after` is the key the new one follows, or `null`
to append to the namespace:

```bash
echo '[{"namespace":"expenses","after":"title","key":"subtitle","fr":"…","en":"…"}]' | pnpm i18n:add
```

Then use it: `useTranslations` in a component, `createTranslator` off the
request locale on the server. Never a string literal in a component, an email
or a push payload — half the people who use this cannot read it.

Remember that the catalogue is the specification: a key that nothing renders
yet is a designed-but-unbuilt screen, not dead weight. If you find one that
matches what you are building, use it rather than adding a second.
