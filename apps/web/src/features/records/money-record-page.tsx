import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import type { MessageKey } from "@mtm/platform/i18n";
import { listEntityHistory } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { loadRecord } from "@/lib/load-record";
import { liveSuccessorHref } from "@/lib/live-lineage";
import { TRAIL_LENGTH } from "@/features/audit/entity-change-history";
import type { SearchValue } from "@/lib/search-params";
import { Page } from "@/components/ui/page";
import { RecordHeader } from "@/features/ledger/record/record-header";
import { LineageBanner } from "@/features/ledger/record/lineage-banner";
import {
  RecordCorrections,
  RecordDocuments,
  RecordFacts,
  RecordTrail,
} from "@/features/ledger/record/record-page";
import type { MoneyRecordKind } from "./record-kind";

/** What the route hands a money record's page. */
export interface RecordPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, SearchValue>>;
}

/** The tab names the kind of record, as the page's eyebrow does. */
export async function recordMetadata(kind: { readonly titleKey: MessageKey }): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t(kind.titleKey) };
}

/**
 * One money record's own page, whatever its kind (`record-kind.ts`).
 *
 * The reader first, then the record — a NOT_FOUND is the 404 — then, for a
 * voided document, its live successor: a voided id opens the record that
 * replaced it, unless the reader followed the lineage banner there and asked
 * for the original by name, in which case the successor is named in the
 * banner instead. The history and whatever else the kind reads come after,
 * together.
 */
export async function MoneyRecordPage<Row>({
  kind,
  params,
  searchParams,
}: RecordPageProps & { kind: MoneyRecordKind<Row> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const record = await loadRecord(id, (recordId) => kind.load(recordId));
  const replaceable = kind.document;
  const lineage = replaceable ? replaceable.lineage(record) : null;
  const replacedByHref =
    replaceable && lineage
      ? await liveSuccessorHref(
          kind.entity,
          lineage,
          (liveId) => replaceable.href(liveId),
          query,
          user,
        )
      : null;
  const t = await getTranslations();
  const [history, view] = await Promise.all([
    listEntityHistory(kind.entity, lineage ? lineage.lineageId : id, user, TRAIL_LENGTH),
    kind.view(record, { id, user, manager: isFleetManager(user.role), t }),
  ]);

  return (
    <Page width="medium">
      <RecordHeader {...view.header} voided={view.voided !== null} />
      {replaceable && lineage ? (
        <LineageBanner
          correctsHref={lineage.correctsId ? replaceable.href(lineage.correctsId) : null}
          replacedByHref={replacedByHref}
        />
      ) : null}
      <RecordFacts {...view.facts} voided={view.voided} />
      {view.documents ? <RecordDocuments {...view.documents} /> : null}
      {view.related ?? null}
      {view.corrections ? <RecordCorrections>{view.corrections}</RecordCorrections> : null}
      <RecordTrail {...view.trail} history={history} />
    </Page>
  );
}
