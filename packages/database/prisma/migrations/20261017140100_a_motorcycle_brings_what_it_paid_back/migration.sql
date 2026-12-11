-- A motorcycle on the road before the books' first day has already paid back
-- part of its launch, and the books hold none of it. The manager says how
-- much, once, and its payback starts from there. Zero for every motorcycle
-- already stored: none of them said anything else.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "motorcycles" ADD COLUMN "recoveredBeforeBooks" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "motorcycles"
  ADD CONSTRAINT "motorcycles_recovered_before_books_not_negative" CHECK ("recoveredBeforeBooks" >= 0);
