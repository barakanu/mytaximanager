import { prisma } from "@mtm/database";
import { tooManyRequests } from "@mtm/domain/errors";
import { tellOperator } from "../notifications/platform-mail";
import type { Actor } from "../shared/actor";
import { assertActiveManager } from "../identity/authorization";
import { asOperator } from "./operators";

/**
 * A short note from a manager to the operator.
 *
 * One row, then a mail. The mail never refuses the row: the console still
 * shows it. Not a thread — there is no reply in the books.
 */

/** How many notes one fleet may send in a day before the form says to wait. */
const NOTES_PER_DAY = 10;

export interface PlatformFeedbackNote {
  readonly id: string;
  readonly fleetId: string;
  readonly fleetName: string;
  readonly fleetReference: string;
  readonly authorName: string;
  readonly body: string;
  readonly createdAt: Date;
}

export async function submitProductFeedback(
  actor: Actor,
  body: string,
  now = new Date(),
): Promise<void> {
  await assertActiveManager(prisma, actor);
  const since = new Date(now.getTime() - 86_400_000);
  const recent = await prisma.productFeedback.count({
    where: { fleetId: actor.fleetId, createdAt: { gte: since } },
  });
  if (recent >= NOTES_PER_DAY) {
    throw tooManyRequests("feedback.tooMany", "Too many notes from this fleet today");
  }
  const fleet = await prisma.fleet.findUniqueOrThrow({
    where: { id: actor.fleetId },
    select: { name: true, reference: true },
  });
  const author = await prisma.user.findUniqueOrThrow({
    where: { id: actor.id },
    select: { name: true },
  });
  await prisma.productFeedback.create({
    data: { authorId: actor.id, body },
  });
  await tellOperator("operatorFeedback", {
    fleet: fleet.name,
    reference: fleet.reference,
    name: author.name,
    body,
  });
}

/** Newest notes, across fleets. The function refuses anyone who is not an operator. */
export async function platformFeedback(operatorId: string): Promise<PlatformFeedbackNote[]> {
  return asOperator(
    operatorId,
    (tx) => tx.$queryRaw<PlatformFeedbackNote[]>`SELECT * FROM platform_feedback()`,
  );
}
