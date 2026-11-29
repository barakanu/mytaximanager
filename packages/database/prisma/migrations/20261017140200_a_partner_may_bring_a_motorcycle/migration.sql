-- A motorcycle may name the capital partner who brought it: bought with their
-- own money, or owned before the books. Its purchase price is then their
-- contribution in kind. Nothing is posted, since no money moved; every
-- motorcycle already stored names nobody.
--
-- Rules only over what this migration adds: no row written before can break them.

ALTER TABLE "motorcycles" ADD COLUMN "contributedById" UUID;

CREATE INDEX "motorcycles_contributedById_idx" ON "motorcycles"("contributedById");

ALTER TABLE "motorcycles" ADD CONSTRAINT "motorcycles_contributedById_fkey" FOREIGN KEY ("contributedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
