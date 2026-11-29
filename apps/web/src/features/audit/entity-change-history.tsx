import { listEntityHistory, type AuditEntityType } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { ChangeHistory } from "@/features/audit/change-history";

/**
 * How many of a fiche's latest changes its panel shows. The service reads no
 * more than it is asked for; a trail only grows.
 */
export const TRAIL_LENGTH = 100;

/**
 * Loads the audit trail for one entity and renders the shared panel.
 *
 * Money detail pages that already hold the lineage call `ChangeHistory`
 * themselves; master-data cards use this wrapper.
 *
 * `canRevert` has no default. It used to default to true, so a caller that
 * forgot it showed whoever read the page a restore control; a page now says,
 * every time, whether its reader may restore.
 */
export async function EntityChangeHistory({
  entityType,
  entityId,
  canRevert,
}: {
  entityType: AuditEntityType;
  entityId: string;
  canRevert: boolean;
}) {
  // The reader is the page's: the session read is memoised for the request.
  const reader = await requireUser();
  const events = await listEntityHistory(entityType, entityId, reader, TRAIL_LENGTH);
  return <ChangeHistory events={events} canRevert={canRevert} embedded />;
}
