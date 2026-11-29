import type { BusinessDay } from "@mtm/domain";
import { type MotorcycleRecord, listPartners, listTasks } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Card, CardBody } from "@/components/ui/card";
import { RecordAttachments } from "@/features/documents/record-attachments";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { EditMotorcycleForm, type EditableMotorcycle } from "./edit-motorcycle-form";

/** How many open tasks the correction form lists for a leaving to close. */
const TASKS_LISTED = 50;

/**
 * The foot of a motorcycle's page: its documents, the form that corrects it
 * (the manager's, anchored at `#edit` for the page's "edit" button) and its
 * history. The form is handed the motorcycle's open tasks, which it proposes
 * to close when the motorcycle is taken out of the fleet.
 */
export async function MotorcycleRecords({
  motorcycle,
  today,
  canManage,
  editing,
}: {
  motorcycle: MotorcycleRecord;
  today: BusinessDay;
  canManage: boolean;
  /** Opened from its own "edit" button: the form stands open from the first paint. */
  editing: boolean;
}) {
  const [openTasks, partners] = canManage
    ? await Promise.all([
        listTasks({ status: "OPEN", motorcycleId: motorcycle.id, limit: TASKS_LISTED }),
        requireUser().then(listPartners),
      ])
    : [[], []];
  return (
    <Card data-testid="motorcycle-records">
      <CardBody className="flex flex-col gap-1">
        <RecordAttachments
          subject={{ motorcycleId: motorcycle.id }}
          day={today}
          initial={motorcycle.attachments}
          readOnly={!canManage}
        />
        {canManage ? (
          <div id="edit" className="scroll-mt-20">
            <EditMotorcycleForm
              motorcycle={editable(motorcycle)}
              today={today}
              defaultOpen={editing}
              openTasks={openTasks.map((task) => ({ id: task.id, title: task.title }))}
              partners={partners}
            />
          </div>
        ) : null}
        <EntityChangeHistory
          entityType="Motorcycle"
          entityId={motorcycle.id}
          canRevert={canManage}
        />
      </CardBody>
    </Card>
  );
}

/**
 * The record's fields and nothing else, named one by one: the form is a
 * client component, and the record carries its assignments, sales and
 * documents, none of which the form needs in the page's payload.
 */
function editable(motorcycle: MotorcycleRecord): EditableMotorcycle {
  return {
    id: motorcycle.id,
    number: motorcycle.number,
    make: motorcycle.make,
    model: motorcycle.model,
    plate: motorcycle.plate,
    status: motorcycle.status,
    acquiredOn: motorcycle.acquiredOn,
    enteredServiceOn: motorcycle.enteredServiceOn,
    leftServiceOn: motorcycle.leftServiceOn,
    purchasePrice: motorcycle.purchasePrice,
    recoveredBeforeBooks: motorcycle.recoveredBeforeBooks,
    contributedById: motorcycle.contributedBy?.id ?? null,
    dailyTarget: motorcycle.dailyTarget,
    maintenanceShare: motorcycle.maintenanceShare,
    notes: motorcycle.notes,
  };
}
