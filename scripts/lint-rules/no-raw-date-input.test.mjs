import rule from "./no-raw-date-input.mjs";
import { ruleTester } from "./rule-tester.mjs";

const form = "/app/apps/web/src/components/some-form.tsx";
const raw = [{ messageId: "raw" }];

ruleTester({ jsx: true }).run("no-raw-date-input", rule, {
  valid: [
    { code: '<input type="text" />', filename: form },
    { code: '<input type="number" />', filename: form },
    { code: "<input type={kind} />", filename: form },
    { code: "<DateField today={today} />", filename: form },
    {
      name: "the date field itself draws the input",
      code: '<input type="date" />',
      filename: "/app/apps/web/src/components/ui/date-field.tsx",
    },
  ],
  invalid: [
    { code: '<input type="date" />', filename: form, errors: raw },
    {
      name: "typed through an expression",
      code: '<input type={"date"} />',
      filename: form,
      errors: raw,
    },
  ],
});
