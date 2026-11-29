-- Money borrowed arrives in an account and is owed back: the type it is
-- recorded under.
--
-- Alone in its migration. PostgreSQL does not let a value added to an enum be
-- used before the transaction that added it has committed, and a migration is
-- applied as one transaction: every rule that names the type is the next
-- migration's.
--
-- Safe on existing books: no row can hold a value its type did not have. No
-- row is read or rewritten.

-- AlterEnum
ALTER TYPE "DebtType" ADD VALUE 'CASH_LOAN';
