import { type FormEvent, startTransition } from "react";

/**
 * A submit handler that leaves the fields as they were once the answer comes.
 *
 * React resets a form whose `action` is a function as soon as that action
 * returns — whatever it returned. Bound to `useActionState`, the sign-in form
 * came back from "wrong password" with the identifier wiped, and the screen
 * that chooses a new password lost both new passwords on a refused temporary
 * one. Dispatching from `onSubmit`, inside a transition, keeps every field; a
 * form that wants one emptied after a refusal does so itself, on purpose.
 *
 * `RecordForm` carries the same rule for the record forms, with the rest of
 * what those share. The forms outside it — signing in, unlocking, choosing a
 * password, handing one out — bind this instead. The form keeps `action` too,
 * for a submit before the page has hydrated.
 */
export function submitKeepingFields(
  dispatch: (formData: FormData) => void,
): (event: FormEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault();
    // The form's fields, and nothing else: no submit here carries a `name`.
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  };
}
