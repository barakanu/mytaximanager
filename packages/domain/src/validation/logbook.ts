import { z } from "zod";
import { LogEntryKind, MAX_LOG_ENTRY_TEXT } from "../logbook";
import { day, shortText } from "./primitives";

/**
 * A note in the logbook: what happened on a day, about a motorcycle, a driver,
 * both, or the fleet.
 *
 * The text is the note; a blank one is refused with the same key an empty
 * field shows. The ceiling is the column's (`MAX_LOG_ENTRY_TEXT`), and the day
 * is checked against the fleet's calendar by the writer, not here.
 */
export const logEntryInputSchema = z.object({
  day,
  kind: z.enum(LogEntryKind),
  text: z
    .string({ message: "common.requiredField" })
    .trim()
    .min(1, "common.requiredField")
    .max(MAX_LOG_ENTRY_TEXT, "validation.textTooLong"),
  motorcycleId: z.uuid().nullish(),
  driverId: z.uuid().nullish(),
});

export type LogEntryInput = z.infer<typeof logEntryInputSchema>;

/** The same note, corrected: which one, and why. */
export const updateLogEntryInputSchema = logEntryInputSchema.safeExtend({
  id: z.uuid(),
  reason: shortText,
});

export type UpdateLogEntryInput = z.infer<typeof updateLogEntryInputSchema>;
