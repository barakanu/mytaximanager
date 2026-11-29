"use server";

import {
  correctMotorcycleSale,
  currentBusinessDay,
  operatingTerms,
  recordMotorcycleSale,
  replaceDriver as replaceStoredDriver,
  saveDriverPaper,
  savePaper,
  upsertMotorcycle,
  voidMotorcycleSale,
} from "@mtm/services";
import {
  correctDriverPaperInputSchema,
  correctMotorcycleInputSchema,
  correctPaperInputSchema,
  correctSaleInputSchema,
  newMotorcycleInputSchema,
  paperInputSchema,
  driverPaperInputSchema,
  replacementInputSchema,
  saleInputSchema,
  splitCorrection,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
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
import { amounts, checked, every, integer, text } from "@/lib/form-fields";

/**
 * Server actions for the motorcycles: adding and correcting one, the papers
 * it rides under, who rides it, and its sale. All of them are a manager's.
 *
 * Every write refreshes every screen: takings are attributed by who rode the
 * motorcycle that day, and the fleet screen, the day and the overview all say
 * which motorcycle is riding on an expired paper.
 */

/** A motorcycle's own fields, as its two forms name them. */
async function motorcycleFields(formData: FormData) {
  const money = await amounts(formData, {
    purchasePrice: "operating",
    recoveredBeforeBooks: "operating",
    dailyTarget: "operating",
    maintenanceShare: "operating",
  });
  if ("refusal" in money) return money;
  // The two daily figures a motorcycle is measured against default to the
  // operation's, which is what the form shows before anything is typed.
  const terms = await operatingTerms();
  return {
    fields: {
      number: integer(formData, "number"),
      make: text(formData, "make"),
      model: text(formData, "model"),
      plate: text(formData, "plate"),
      status: text(formData, "status") ?? "ACTIVE",
      acquiredOn: text(formData, "acquiredOn"),
      enteredServiceOn: text(formData, "enteredServiceOn"),
      leftServiceOn: text(formData, "leftServiceOn"),
      purchasePrice: money.values.purchasePrice,
      // Asked only of a motorcycle on the road before the books; absent, nothing.
      recoveredBeforeBooks: money.values.recoveredBeforeBooks ?? 0,
      contributedById: text(formData, "contributedById"),
      dailyTarget: money.values.dailyTarget ?? terms.defaultDailyTarget,
      maintenanceShare: money.values.maintenanceShare ?? terms.defaultMaintenanceShare,
      notes: text(formData, "notes"),
    },
  };
}

/** Adds a motorcycle, with the driver who takes it, chosen on the same form. */
export async function addMotorcycle(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await motorcycleFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = newMotorcycleInputSchema.safeParse({
    ...read.fields,
    riderId: text(formData, "riderId"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  let written: { readonly id: string };
  try {
    written = await upsertMotorcycle(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.motorcycle.add.failed");
  }
  revalidateEverything();
  redirectIfFromSetup(formData);
  return afterCreate("motorcycle", written);
}

/**
 * Corrects a motorcycle, saying why. Who rides it changes through a handover.
 * Taken out of the fleet, it closes with it the open tasks its form listed,
 * when the manager left them ticked.
 */
export async function correctMotorcycle(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await motorcycleFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = correctMotorcycleInputSchema.safeParse({
    ...read.fields,
    id: text(formData, "id"),
    reason: text(formData, "reason"),
    closeTaskIds: checked(formData, "closeTasks") ? every(formData, "closeTaskId") : [],
    termsFrom: text(formData, "termsFrom"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await upsertMotorcycle(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.motorcycle.correct.failed");
  }
  revalidateEverything();
  return OK;
}

/** A paper's own fields, as its form names them. */
function paperFields(formData: FormData) {
  return {
    motorcycleId: text(formData, "motorcycleId"),
    kind: text(formData, "kind"),
    label: text(formData, "label"),
    issuedOn: text(formData, "issuedOn"),
    expiresOn: text(formData, "expiresOn"),
    reference: text(formData, "reference"),
    notes: text(formData, "notes"),
  };
}

/** Records a paper a motorcycle rides under. */
export async function addPaper(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = paperInputSchema.safeParse(paperFields(formData));
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await savePaper(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.paper.add.failed");
  }
  revalidateEverything();
  return OK;
}

/** Corrects a paper already recorded, saying why. */
export async function correctPaper(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = correctPaperInputSchema.safeParse({
    ...paperFields(formData),
    id: text(formData, "id"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await savePaper(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.paper.correct.failed");
  }
  revalidateEverything();
  return OK;
}

/** A driver's paper, as its form names it. */
function driverPaperFields(formData: FormData) {
  return {
    driverId: text(formData, "driverId"),
    kind: text(formData, "kind"),
    label: text(formData, "label"),
    issuedOn: text(formData, "issuedOn"),
    expiresOn: text(formData, "expiresOn"),
    reference: text(formData, "reference"),
    notes: text(formData, "notes"),
  };
}

/** Records a paper a driver rides under. */
export async function addDriverPaper(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = driverPaperInputSchema.safeParse(driverPaperFields(formData));
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await saveDriverPaper(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.paper.add.failed");
  }
  revalidateEverything();
  return OK;
}

/** Corrects a driver paper already recorded, saying why. */
export async function correctDriverPaper(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = correctDriverPaperInputSchema.safeParse({
    ...driverPaperFields(formData),
    id: text(formData, "id"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await saveDriverPaper(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.paper.correct.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Puts a driver on a motorcycle from a day, taking over from whoever rode it.
 *
 * The one form for both a first assignment and a handover: which of the two it
 * is depends on the motorcycle's rider that day, which the service reads under
 * a lock rather than the page guessing from what it rendered.
 */
export async function replaceDriver(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = replacementInputSchema.safeParse({
    motorcycleId: text(formData, "motorcycleId"),
    driverId: text(formData, "driverId"),
    startsOn: text(formData, "startsOn"),
    notes: text(formData, "notes"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await replaceStoredDriver(parsed.data, user, await currentBusinessDay());
  } catch (error) {
    return failure(error, "fleet.rider.replace.failed");
  }
  revalidateEverything();
  return OK;
}

/** The fields a sale and its correction share. */
async function saleFields(formData: FormData) {
  const money = await amounts(formData, { amount: "operating" });
  if ("refusal" in money) return money;
  return {
    fields: {
      clientMutationId: text(formData, "clientMutationId"),
      motorcycleId: text(formData, "motorcycleId"),
      date: text(formData, "date"),
      ...money.values,
      account: text(formData, "account"),
      note: text(formData, "note"),
    },
  };
}

export async function createMotorcycleSale(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await saleFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = saleInputSchema.safeParse(read.fields);
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await recordMotorcycleSale(parsed.data, user);
  } catch (error) {
    return failure(error, "fleet.sale.create.failed");
  }
  revalidateEverything();
  return afterCreate("sale");
}

export async function correctMotorcycleSaleEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await saleFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = correctSaleInputSchema.safeParse({
    ...read.fields,
    id: text(formData, "id"),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  const { id, changeReason, input } = splitCorrection(parsed.data);
  try {
    await correctMotorcycleSale(id, input, changeReason, user);
  } catch (error) {
    return failure(error, "fleet.sale.correct.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidMotorcycleSaleEntry = voidEntry(
  "fleet.sale.void.failed",
  managerForAction,
  (input, user) => voidMotorcycleSale(input.id, input.reason, user),
);
