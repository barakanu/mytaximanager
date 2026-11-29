import "server-only";

import { notFound } from "next/navigation";
import { AppError } from "@mtm/domain/errors";
import { isUuid } from "@/lib/uuid";

/**
 * Loads the record a path segment names, or the 404 page.
 *
 * The id is checked before the read, not only after: a segment that is not one
 * this system could have minted — a stale link, a crawler, a typed URL — names
 * no record, and letting PostgreSQL refuse the value instead hands the reader a
 * 500 that says the books are broken when the address simply is. `isUuid` is
 * the narrower question of the two, so the 404 comes first and the round-trip
 * never happens.
 */
export async function loadRecord<T>(id: string, load: (id: string) => Promise<T>): Promise<T> {
  if (!isUuid(id)) notFound();
  try {
    return await load(id);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
}
