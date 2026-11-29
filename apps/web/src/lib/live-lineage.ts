import "server-only";

import { redirect } from "next/navigation";
import type { Route } from "next";
import { type Actor, liveDocumentId, type AuditEntityType } from "@mtm/services";
import { hrefWith } from "@/lib/routes";
import { flagParam, type SearchValue } from "@/lib/search-params";

/**
 * The search parameter that asks for a voided record as it was, rather than
 * for the live one that replaced it.
 *
 * The lineage banner on a correction offers the original; a link to it that
 * the redirect below sent straight back would say nothing.
 */
const ORIGINAL_QUERY = "original";

/** `href`, asking for that record even once a successor has replaced it. */
export function originalHref(href: Route): Route {
  return hrefWith(href, { [ORIGINAL_QUERY]: "1" });
}

/** Whether the request asked for the record as it was. */
function wantsOriginal(params: Record<string, SearchValue>): boolean {
  return flagParam(params[ORIGINAL_QUERY]);
}

/**
 * The live successor of a voided record, as the page to open.
 *
 * After a correction the old id is voided and a new row carries the lineage.
 * Bookmarks and post-save refreshes still name the cancelled id; sending the
 * reader to the live one keeps the fiche they meant to look at — unless they
 * followed the lineage banner here and asked for the original by name, in
 * which case the successor's page comes back for the banner to offer.
 *
 * `null` when nothing replaced the record: a live one, or a void that was
 * not a correction. One query either way, made only for a voided record.
 */
export async function liveSuccessorHref(
  entityType: AuditEntityType,
  record: { readonly id: string; readonly lineageId: string; readonly voidedAt: Date | null },
  hrefFor: (liveId: string) => Route,
  query: Record<string, SearchValue>,
  reader: Actor,
): Promise<Route | null> {
  if (!record.voidedAt) return null;
  const liveId = await liveDocumentId(entityType, record.lineageId, reader);
  if (!liveId || liveId === record.id) return null;
  const href = hrefFor(liveId);
  if (!wantsOriginal(query)) redirect(href);
  return href;
}
