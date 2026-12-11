"use server";

import {
  correctContribution,
  correctPayout,
  recordContribution,
  recordPayout,
  voidContribution,
  voidPayout,
} from "@mtm/services";
import {
  contributionInputSchema,
  correctContributionInputSchema,
  correctPayoutInputSchema,
  payoutInputSchema,
  splitCorrection,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction, userForAction } from "@/lib/session";
import {
  type FormState,
  OK,
  afterCreate,
  failure,
  formRefusal,
  redirectIfFromSetup,
  revalidateEverything,
  voidEntry,
} from "@/lib/form-action";
import { amounts, text } from "@/lib/form-fields";

/**
 * Server actions for the capital: what the partners put in and take out.
 *
 * A partner records, corrects and cancels their own contribution — the
 * service decides whether the one named is theirs; a payout is a manager's.
 * Neither ever queues: capital is recorded sitting down, with a connection.
 */

/** The fields a contribution and its correction share. */
async function contributionFields(formData: FormData) {
  const money = await amounts(formData, {
    amount: "operating",
    foreignAmount: "foreign",
    foreignFees: "foreign",
  });
  if ("refusal" in money) return money;
  return {
    fields: {
      clientMutationId: text(formData, "clientMutationId"),
      date: text(formData, "date"),
      partnerId: text(formData, "partnerId"),
      ...money.values,
      reference: text(formData, "reference"),
      purpose: text(formData, "purpose"),
    },
  };
}

/** The fields a payout and its correction share. */
async function payoutFields(formData: FormData) {
  const money = await amounts(formData, { amount: "operating" });
  if ("refusal" in money) return money;
  return {
    fields: {
      clientMutationId: text(formData, "clientMutationId"),
      partnerId: text(formData, "partnerId"),
      date: text(formData, "date"),
      ...money.values,
      account: text(formData, "account"),
      reference: text(formData, "reference"),
      note: text(formData, "note"),
    },
  };
}

export async function createContribution(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const read = await contributionFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = contributionInputSchema.safeParse(read.fields);
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await recordContribution(parsed.data, user);
  } catch (error) {
    return failure(error, "capital.contribution.create.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return afterCreate("contribution");
}

/**
 * Replacing a live contribution with corrected facts, with the change comment
 * every correction carries. Field-originated kinds (takings, expenses, debts,
 * repayments) are corrected through the offline queue instead.
 */
export async function correctContributionEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const read = await contributionFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = correctContributionInputSchema.safeParse({
    ...read.fields,
    id: text(formData, "id"),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  const { id, changeReason, input } = splitCorrection(parsed.data);
  try {
    await correctContribution(id, input, changeReason, user);
  } catch (error) {
    return failure(error, "capital.contribution.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidContributionEntry = voidEntry(
  "capital.contribution.void.failed",
  userForAction,
  (input, user) => voidContribution(input.id, input.reason, user),
);

export async function createPayout(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await payoutFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = payoutInputSchema.safeParse(read.fields);
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await recordPayout(parsed.data, user);
  } catch (error) {
    return failure(error, "capital.payout.create.failed");
  }
  revalidateEverything();
  return afterCreate("payout");
}

export async function correctPayoutEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await payoutFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = correctPayoutInputSchema.safeParse({
    ...read.fields,
    id: text(formData, "id"),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  const { id, changeReason, input } = splitCorrection(parsed.data);
  try {
    await correctPayout(id, input, changeReason, user);
  } catch (error) {
    return failure(error, "capital.payout.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidPayoutEntry = voidEntry(
  "capital.payout.void.failed",
  managerForAction,
  (input, user) => voidPayout(input.id, input.reason, user),
);
