import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay, DriverPaperKind, PaperKind } from "@mtm/domain";
import type {
  DriverPaperRecord,
  DriverPaperState,
  MotorcyclePaperState,
  PaperRecord,
} from "@mtm/services";
import { Icon } from "@/components/ui/icon";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { joinParts } from "@/components/domain/row-parts";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { formatDay } from "@/lib/day";
import { enumLabel } from "@mtm/platform/i18n";
import { PaperForm } from "./paper-form";
import { PaperStatusBadge } from "./paper-status";

/**
 * One paper as a row: what it is, its reference and issue date, and the
 * badge that says whether it still covers the motorcycle or the driver. An
 * expected kind with no paper is a row too, so the absence is read where the
 * paper would be.
 *
 * Not a `RecordRow`: a row here opens no page of its own, and for the manager
 * it carries the correction form and the history underneath instead.
 */
export async function PaperRow({
  state,
  paper,
  today,
  isManager,
  muted = false,
  missing,
  ...holder
}: {
  state: MotorcyclePaperState | DriverPaperState;
  paper: PaperRecord | DriverPaperRecord | undefined;
  today: BusinessDay;
  isManager: boolean;
  muted?: boolean;
  missing: string;
} & ({ motorcycleId: string } | { driverId: string })) {
  const t = await getTranslations();
  const format = await getFormatter();
  const forDriver = "driverId" in holder;
  const title =
    state.label ??
    (forDriver
      ? enumLabel(t, "driverPaperKind", state.kind as DriverPaperKind)
      : enumLabel(t, "paperKind", state.kind as PaperKind));
  const meta = paper
    ? joinParts(t("common.separator"), [
        paper.reference,
        paper.issuedOn
          ? t("paper.issuedOnDate", {
              date: formatDay(format, paper.issuedOn),
            })
          : null,
      ])
    : missing;

  return (
    <li
      data-testid="paper-row"
      data-kind={state.kind}
      data-paper={paper?.id ?? ""}
      className="flex flex-col"
    >
      {/* On a phone the badge says a date and takes the width a title needs,
          so it goes under the title there; beside it from a tablet up. */}
      <div className="flex min-h-14 items-start gap-3 px-4 py-3 sm:items-center">
        <Icon
          name="file"
          size="1.25rem"
          className={muted ? "text-line-strong mt-1 shrink-0" : "text-ink-faint mt-1 shrink-0"}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <span className="max-w-full min-w-0 sm:flex-1">
            <span
              className={
                muted
                  ? "text-ink-faint block truncate text-sm font-medium"
                  : "text-ink block truncate text-sm font-medium"
              }
            >
              {title}
            </span>
            {meta ? (
              <span className="text-ink-faint mt-1 block truncate text-xs">{meta}</span>
            ) : null}
          </span>
          <span className="shrink-0">
            <PaperStatusBadge
              status={state.status}
              expiresOn={state.expiresOn}
              today={today}
              detailed
            />
          </span>
        </div>
      </div>
      {isManager && paper ? (
        <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 pb-3">
          <LazyDisclosure
            tone="quiet"
            icon="edit"
            summary={t("paper.editTitle")}
            testId="paper-edit"
          >
            {"motorcycleId" in holder ? (
              <PaperForm
                motorcycleId={holder.motorcycleId}
                today={today}
                paper={{
                  id: paper.id,
                  kind: paper.kind,
                  label: paper.label,
                  issuedOn: paper.issuedOn,
                  expiresOn: paper.expiresOn,
                  reference: paper.reference,
                  notes: paper.notes,
                }}
              />
            ) : (
              <PaperForm
                driverId={holder.driverId}
                today={today}
                paper={{
                  id: paper.id,
                  kind: paper.kind,
                  label: paper.label,
                  issuedOn: paper.issuedOn,
                  expiresOn: paper.expiresOn,
                  reference: paper.reference,
                  notes: paper.notes,
                }}
              />
            )}
          </LazyDisclosure>
          <EntityChangeHistory
            entityType={"motorcycleId" in holder ? "MotorcyclePaper" : "DriverPaper"}
            entityId={paper.id}
            canRevert={isManager}
          />
        </div>
      ) : null}
    </li>
  );
}
