import { invalidInput } from "@mtm/domain/errors";
import { fieldMessageKeys } from "@mtm/domain/validation";

/** A schema a request is parsed by, as far as rebuilding one from a snapshot needs. */
interface InputSchema<Input> {
  safeParse(
    value: unknown,
  ):
    | { readonly success: true; readonly data: Input }
    | { readonly success: false; readonly error: Parameters<typeof fieldMessageKeys>[0] };
}

/**
 * A request rebuilt from a snapshot the trail kept, judged by the schema a
 * form's request is judged by: a revert cannot recreate what a form would now
 * refuse — a category retired since, a note grown past its limit. The first
 * refusal is the one reported, by its catalogue key.
 */
export function restoredInput<Input>(
  schema: InputSchema<Input>,
  fields: Readonly<Record<string, unknown>>,
): Input {
  const parsed = schema.safeParse(fields);
  if (parsed.success) return parsed.data;
  const [key = "errors.INVALID_INPUT"] = Object.values(fieldMessageKeys(parsed.error));
  throw invalidInput(key, "A restored record no longer passes validation");
}
