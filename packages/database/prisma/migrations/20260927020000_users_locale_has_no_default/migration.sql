-- An account's language is said by whoever opens the account, never by the
-- schema.
--
-- `users.locale` defaulted to one language of the catalogue, written into the
-- schema as a literal: a deployment for another fleet opened accounts in it
-- whatever it was configured with, and nothing said so. The application now
-- names the language on every insert — the caller's choice, or `@mtm/i18n`'s
-- configured default — the seed names the placeholders', and the first-manager
-- bootstrap names the one it was given (or the only one installed).
--
-- Safe on existing books: the column stays NOT NULL with its foreign key to
-- `locales`, every row already holds a language, and no row is rewritten. An
-- insert that names none now fails on NOT NULL instead of being given one.

ALTER TABLE "users" ALTER COLUMN "locale" DROP DEFAULT;
