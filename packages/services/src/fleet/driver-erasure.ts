import { prisma } from "@mtm/database";
import { dateToBusinessDay, todayIn } from "@mtm/domain";
import { conflict } from "@mtm/domain/errors";
import { systemReason } from "../audit/events";
import { removeAttachmentsInTransaction } from "../evidence/records";
import { deleteQueuedObjects } from "../evidence/object-deletions";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { operatingTerms } from "../shared/terms";
import { closeAssignments } from "./assignments";
import { eraseDriverPaperIdentifiers } from "./driver-papers";
import { DRIVER } from "./drivers";
import { updateMasterData } from "./master-data";
import { eraseSuspensionNotes } from "./suspensions";

/**
 * The erasure of what identifies a driver once they have left: one-way, and
 * kept apart from the roster's writers, whose corrections it closes for good.
 */

/**
 * Erases what identifies a driver who has left: the name, the phone number,
 * the notes and every document attached to them, in one transaction, at the
 * instant `now` the caller read. The row stays, for the takings and advances
 * that name it.
 */
export async function anonymizeDriver(driverId: string, actor: Actor, now: Date): Promise<void> {
  await assertFleetManager(actor);
  const today = todayIn(await operatingTerms(), now);
  const change = { actorId: actor.id, reason: null, action: "ANONYMIZE" as const };

  const objectKeys = await prisma.$transaction(async (tx) => {
    let keys: string[] = [];
    await updateMasterData(tx, DRIVER, driverId, change, async (driver) => {
      if (driver.anonymizedAt) return null;
      if (driver.status !== "LEFT") {
        throw conflict(
          "driver.anonymizeRequiresLeft",
          "Only a driver who has left can be anonymised",
        );
      }
      // Photographs of the person go with the name, in the same transaction: a
      // licence scan is the most personal thing this application holds, and
      // clearing a phone number while keeping the picture — or removing the
      // picture of someone who is then not anonymised — would be a promise only
      // half kept. The objects are queued here and deleted after commit.
      keys = await removeAttachmentsInTransaction(tx, { driverId }, actor.id);
      // Why a person was kept off duty is about that person too.
      await eraseSuspensionNotes(tx, driverId);
      await eraseDriverPaperIdentifiers(tx, driverId);

      // A record written before leaving closed assignments may still hold one
      // open. Left running, it would keep that motorcycle assigned for ever to a
      // person nobody can see or end.
      await closeAssignments(
        tx,
        { driverId },
        driver.leftOn ? dateToBusinessDay(driver.leftOn) : today,
        actor.id,
        systemReason("driverAnonymized"),
      );
      return tx.driver.update({
        where: { id: driverId },
        data: { name: "", phone: null, notes: null, anonymizedAt: now },
      });
    });
    return keys;
  });
  await deleteQueuedObjects(objectKeys);
}
