import type { BusinessDay } from "@mtm/domain";
import { type DriverAdvances, type DriverSummary, listTasks } from "@mtm/services";
import { Card, CardBody } from "@/components/ui/card";
import { RecordAttachments } from "@/features/documents/record-attachments";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { PersonalDataExportLink } from "@/features/identity/personal-data-export-link";
import { AnonymizeDriverForm } from "./anonymize-form";
import { EditDriverForm, type EditableDriver } from "./edit-driver-form";

/** How many open tasks the correction form lists for a leaving to close. */
const TASKS_LISTED = 50;

/**
 * The manager's foot of a driver's page: their documents, the export of their
 * personal data, the correction form (anchored at `#edit` for the page's
 * "edit" button) and, once they have left, the erasure — then the history.
 * An anonymised record keeps only its history.
 *
 * The correction form is handed what the driver still owes and still has to
 * do, which it proposes to settle when they are marked as gone.
 */
export async function DriverRecords({
  driver,
  today,
  editing,
  reauthConfirmed,
  owed,
}: {
  driver: DriverSummary;
  today: BusinessDay;
  /** Their open advances, advance by advance. */
  owed: DriverAdvances | null;
  /** Opened from its own "edit" button: the form stands open from the first paint. */
  editing: boolean;
  /**
   * Whether the anonymisation form, and a leaving that writes an advance off,
   * may leave the password out: it was typed on this session within the last
   * few minutes.
   */
  reauthConfirmed: boolean;
}) {
  const anonymised = driver.anonymizedAt !== null;
  const openTasks = anonymised
    ? []
    : await listTasks({ status: "OPEN", driverId: driver.id, limit: TASKS_LISTED });
  return (
    <Card data-testid="driver-records">
      <CardBody className="flex flex-col gap-1">
        {!anonymised ? (
          <>
            {/* Withdrawn along with the personal data: anonymising deletes
                the files as well as the name, which is what makes the
                promise on the privacy page true. */}
            <RecordAttachments
              subject={{ driverId: driver.id }}
              day={today}
              initial={driver.attachments}
            />
            <PersonalDataExportLink kind="driver" id={driver.id} />
            <div id="edit" className="scroll-mt-20">
              <EditDriverForm
                today={today}
                driver={editableFacts(driver)}
                defaultOpen={editing}
                reauthConfirmed={reauthConfirmed}
                leaving={{
                  advances: owed?.advances ?? [],
                  tasks: openTasks.map((task) => ({ id: task.id, title: task.title })),
                }}
              />
            </div>
            {driver.status === "LEFT" ? (
              <AnonymizeDriverForm driverId={driver.id} reauthConfirmed={reauthConfirmed} />
            ) : null}
          </>
        ) : null}
        <EntityChangeHistory entityType="Driver" entityId={driver.id} canRevert={!anonymised} />
      </CardBody>
    </Card>
  );
}

/**
 * The record's fields and nothing else, named one by one: the form is a
 * client component, and the record carries its rides and documents, which
 * the form does not need in the page's payload.
 */
function editableFacts(driver: DriverSummary): EditableDriver {
  return {
    id: driver.id,
    name: driver.name,
    phone: driver.phone,
    status: driver.status,
    joinedOn: driver.joinedOn,
    leftOn: driver.leftOn,
    notes: driver.notes,
  };
}
